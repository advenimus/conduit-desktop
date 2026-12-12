// @vitest-environment node
// The channels behind Settings, Memory: plain arguments in, opened text out, never a sealed value or a key.
import { afterEach, describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { appMemoryPorts } from '../../services/memory/app-memory.js';
import { memoryHomeOf, type HomeVault } from '../../services/memory/default-home.js';
import { inMemoryUses } from '../../services/memory/memory-uses.js';
import { saveMemory } from '../../services/memory/memory-store.js';
import { makeVault, removeVaults, type TestVault } from '../../services/memory/__tests__/memory-vaults.js';
import { registerMemorySettingsHandlers, type MemorySettingsDeps } from '../memory-settings.js';
import type { VaultRoles } from '../../services/memory/memory-overview.js';

const NO_TEAM = { agentMemory: () => 'unknown' as const, person: () => null };

afterEach(removeVaults);

const claude = { kind: 'agent' as const, name: 'Claude' };

function setUp(options: { roles?: VaultRoles; useMemory?: boolean } = {}) {
  const personal = makeVault('Personal');
  const second = makeVault('Second');
  const lab = makeVault('Lab', 'team');
  const open = new OpenVaultRegistry<TestVault['vault']>();
  for (const v of [personal, second, lab]) open.open({ id: v.id, kind: v.kind, vault: v.vault, name: v.kind === 'team' ? v.name : null, teamId: v.kind === 'team' ? 't1' : null });
  const stored = { useMemory: options.useMemory ?? true, chosen: null as HomeVault | null };
  const deps: MemorySettingsDeps = {
    openVaults: open,
    ports: () => appMemoryPorts(open, null, () => memoryHomeOf({ chosen: stored.chosen, startup: null, recent: [personal.file] }), inMemoryUses(), NO_TEAM),
    roles: async () => options.roles ?? (() => 'editor'),
    useMemory: { get: () => stored.useMemory, set: (on) => void (stored.useMemory = on) },
    chosenHome: { get: () => stored.chosen, set: (home) => void (stored.chosen = home) },
  };
  const handlers = new Map<string, (event: unknown, raw: unknown) => unknown>();
  registerMemorySettingsHandlers(() => deps, { handle: (channel, fn) => void handlers.set(channel, fn) });
  const call = async (channel: string, raw?: unknown) => handlers.get(channel)!({}, raw);
  return { personal, second, lab, stored, call, ports: deps.ports };
}

describe('memory_overview', () => {
  it('lists the open vaults with opened text, and nothing sealed or keyed', async () => {
    const { personal, call, ports } = setUp();
    const saved = saveMemory(ports(), { text: 'I like short answers', about: 'you' }, claude);

    const overview = (await call('memory_overview')) as { vaults: { id: string; memories: { id: string; text: string }[] }[] };

    expect(overview.vaults.find((v) => v.id === personal.id)!.memories.map((m) => [m.id, m.text])).toEqual([[saved.id, 'I like short answers']]);
    expect(JSON.stringify(overview)).not.toContain(personal.vault.getEntryMeta(saved.id).config.memory_text as string);
  });

  it('shows a team vault read only when the server does not say the user is an editor', async () => {
    const { personal, second, lab, call } = setUp({ roles: (v) => (v.kind === 'team' ? 'viewer' : null) });
    const overview = (await call('memory_overview')) as { vaults: { id: string; canWrite: boolean }[] };
    expect(overview.vaults.map((v) => [v.id, v.canWrite])).toEqual([[personal.id, true], [second.id, true], [lab.id, false]]);
  });
});

describe('memory_edit, memory_delete and memory_move', () => {
  it('change the memory the request names, as the user', async () => {
    const { personal, second, call, ports } = setUp();
    const saved = saveMemory(ports(), { text: 'I like long answers', about: 'you' }, claude);

    await call('memory_edit', { vaultId: personal.id, memoryId: saved.id, text: 'I like short answers' });
    const moved = (await call('memory_move', { vaultId: personal.id, memoryId: saved.id, targetVaultId: second.id })) as { id: string };
    expect(second.vault.getEntryMeta(moved.id).name).toBe('Memory');
    await call('memory_delete', { vaultId: second.id, memoryId: moved.id });

    expect([personal, second].map((v) => v.vault.listEntries().length)).toEqual([0, 0]);
  });

  it('refuse a request that does not name what it needs', async () => {
    const { call } = setUp();
    await expect(call('memory_edit', { vaultId: 'a', memoryId: 'b' })).rejects.toThrow(/text/);
    await expect(call('memory_delete', null)).rejects.toThrow(/vaultId/);
    await expect(call('memory_move', { vaultId: 'a', memoryId: 'b' })).rejects.toThrow(/targetVaultId/);
  });

  it('refuse a team viewer with a plain message', async () => {
    const { lab, call } = setUp({ roles: (v) => (v.kind === 'team' ? 'viewer' : null) });
    await expect(call('memory_delete', { vaultId: lab.id, memoryId: 'x' })).rejects.toThrow(/only read/);
  });
});

describe('the "Use memory" switch and the memory home', () => {
  it('memory_settings_get tells the switch and the home with its choices', async () => {
    const { personal, call } = setUp({ useMemory: false });
    const settings = (await call('memory_settings_get')) as { useMemory: boolean; home: { choices: { id: string }[]; current: { id: string } | null; chosen: boolean } };
    expect(settings.useMemory).toBe(false);
    expect(settings.home.choices.map((c) => c.id)).toEqual([personal.id, 'second-id']);
    expect(settings.home).toMatchObject({ current: { id: personal.id }, chosen: false });
  });

  it('memory_use_set keeps the switch, and refuses anything but on or off', async () => {
    const { stored, call } = setUp();
    expect(await call('memory_use_set', { on: false })).toBe(false);
    expect(stored.useMemory).toBe(false);
    await expect(call('memory_use_set', { on: 'off' })).rejects.toThrow(/on/);
    expect(stored.useMemory).toBe(false);
  });

  it('memory_home_set keeps a personal vault as the home, and none goes back to the default', async () => {
    const { second, stored, call } = setUp();
    const picked = (await call('memory_home_set', { vaultId: second.id })) as { chosen: boolean; current: { id: string } };
    expect([picked.chosen, picked.current.id]).toEqual([true, second.id]);
    expect(stored.chosen).toEqual({ path: second.file, lineageId: second.id });
    const reset = (await call('memory_home_set', { vaultId: null })) as { chosen: boolean };
    expect([reset.chosen, stored.chosen]).toEqual([false, null]);
  });

  it('memory_home_set refuses a team vault and keeps the home it had', async () => {
    const { lab, stored, call } = setUp();
    await expect(call('memory_home_set', { vaultId: lab.id })).rejects.toThrow(/personal vault/);
    expect(stored.chosen).toBeNull();
  });
});
