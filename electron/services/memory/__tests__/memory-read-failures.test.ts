// @vitest-environment node
// A read that fails is not a read that found nothing: a vault error is never "gone" or "new", and
// every failure the memory module skips is logged by its kind only, never its message.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenVaultRegistry } from '../../open-vaults.js';
import { readMemoryHistory, type MemoryEditor, type MemoryMeta } from '../memory-model.js';
import { memoryOverview } from '../memory-overview.js';
import { newMemoryConfig } from '../memory-seal.js';
import { keepMemory, undoToKept } from '../memory-manage.js';
import { vaultRolesOf } from '../memory-roles.js';
import { chatMemories, forgetMemories, listMemories, MemoryError, saveMemory, undoMemoryChange } from '../memory-store.js';
import { fileMemoryUses } from '../memory-uses.js';
import { agentTeamMemory, anyRole, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };
const dirs: string[] = [];

afterEach(() => {
  removeVaults();
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const thrown = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a failure');
};

const failingReads = (v: TestVault) => vi.spyOn(v.vault, 'getEntryMeta').mockImplementation(() => {
  throw new Error('database disk image is malformed');
});

describe('a vault read that fails', () => {
  it('is not "no memory with that id"', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    failingReads(home);

    const failure = thrown(() => forgetMemories(ports, { ids: [saved.id] }, claude));

    expect(failure).not.toBeInstanceOf(MemoryError);
    expect((failure as Error).message).toContain('malformed');
  });

  it('is not "the secret went with it" on Undo of a forget', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'you' }, claude);
    const secretId = home.vault.listEntries().find((e) => e.entry_type === 'credential')!.id;
    const [forgotten] = forgetMemories(ports, { ids: [saved.id] }, claude);
    home.vault.createEntry({ id: secretId, name: 'Lab Wi-Fi', entry_type: 'credential', password: 'hunter22-lab' });
    failingReads(home);

    expect(thrown(() => undoMemoryChange(ports, anyRole, forgotten))).not.toBeInstanceOf(MemoryError);
  });
});

describe('a kept text no key opens', () => {
  function waitingWithUnreadableKeptText() {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault' }, claude);
    clock.tick();
    keepMemory(ports, anyRole, { vaultId: lab.id, memoryId: saved.id });
    clock.tick();
    saveMemory(ports, { text: 'Deploys on Thursdays', about: 'vault', replaces: [saved.id] }, claude);
    const stranger = makeVault('Stranger');
    const config = lab.vault.getEntryMeta(saved.id).config;
    const history = readMemoryHistory(config).map((r, i) => (i === 0 ? { ...r, text: stranger.vault.sealText('Deploys on Fridays', saved.id) } : r));
    lab.vault.updateEntry(saved.id, { config: { ...config, memory_history: history } });
    return { lab, ports, id: saved.id };
  }

  it('leaves the memory out of chats as unreadable, not as a new memory', () => {
    const { ports } = waitingWithUnreadableKeptText();

    expect(chatMemories(ports)).toMatchObject({ count: 0, unreadable: 1 });
    expect(listMemories(ports, {})).toMatchObject({ memories: [], unreadable: 1 });
  });

  it('makes Undo from review say it cannot be opened, never that the memory is new', () => {
    const { lab, ports, id } = waitingWithUnreadableKeptText();

    const failure = thrown(() => undoToKept(ports, anyRole, { vaultId: lab.id, memoryId: id }));

    expect(failure).toMatchObject({ code: 'UNREADABLE' });
    expect((failure as Error).message).not.toMatch(/new/);
  });
});

describe('failures that cost only an order or a role', () => {
  it('a team vault whose members the server cannot list is read only, and the failure is logged without its message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const open = new OpenVaultRegistry<object>();
    open.open({ id: 'tv-1', kind: 'team', vault: {}, name: 'Acme Ops', teamId: 't1' });

    const roles = await vaultRolesOf(open, async () => {
      throw new Error('token abc123 expired');
    }, 'me');

    expect(roles({ id: 'tv-1', kind: 'team' })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('abc123');
  });

  it('a uses file that is not JSON starts empty, and the failure is logged without its content', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-uses-'));
    dirs.push(dir);
    const file = path.join(dir, 'memory-uses.json');
    const id = crypto.randomUUID();
    fs.writeFileSync(file, `{"v":1,"uses":{"${id}":`);

    expect(fileMemoryUses(() => file).of(id)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(id);
  });
});

describe('a ref check whose read fails', () => {
  it('is not "the ref points outside the vault"', async () => {
    const { secretProblem } = await import('../memory-secrets.js');
    const own = { getEntryMeta: () => {
      throw new Error('database disk image is malformed');
    } };

    expect(() => secretProblem('{{secret:11111111-2222-4333-8444-555555555555|Wi-Fi}}', own, 'Personal', [])).toThrow(/malformed/);
  });
});

describe('a team memory another device wrote in the wrong shape', () => {
  it('is left out, and the vault\'s other memories still load and list', () => {
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([team], undefined, { home: null });
    const good = agentTeamMemory(team, 'Restart servers only after 6 pm', { kind: 'user' }, '2026-12-12T09:00:00.000Z');
    keepMemory(ports, () => 'editor', { vaultId: team.id, memoryId: good });
    const config = newMemoryConfig(team.vault, 'odd', { text: 'Odd one', about: 'vault', editor: { kind: 'agent', name: 'Claude' }, at: '2026-12-12T09:30:00.000Z', kept: true });
    const { last_editor: _gone, ...meta } = config.memory as MemoryMeta;
    team.vault.createEntry({ id: 'odd', name: 'Memory', entry_type: 'document', notes: null, tags: [], config: { ...config, memory: meta } });

    expect(chatMemories(ports)).toMatchObject({ count: 1, unreadVaults: 0 });
    expect(listMemories(ports, {}).memories.map((m) => m.id)).toEqual([good]);
    expect(memoryOverview(ports, () => 'editor').vaults[0].memories.map((m) => m.id)).toEqual([good]);
  });
});
