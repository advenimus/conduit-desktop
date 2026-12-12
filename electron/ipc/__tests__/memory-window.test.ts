// @vitest-environment node
/** Memories are left out of the entry data the window receives (spec M4.1): it never gets a sealed value. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inMemoryUses } from '../../services/memory/memory-uses.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  shell: { openExternal: async () => undefined, openPath: async () => '' },
  app: { getPath: () => os.tmpdir() },
}));

let state: { openVaults: unknown; authService: unknown };
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { ConduitVault } = await import('../../services/vault/vault.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { saveMemory } = await import('../../services/memory/memory-store.js');
const { registerEntryHandlers } = await import('../entry.js');

let dir: string;
let vault: InstanceType<typeof ConduitVault>;
let memoryId: string;

const invoke = async (channel: string, args: Record<string, unknown> = {}) => handlers.get(channel)!({}, { vaultId: 'lin-A', ...args });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-memory-window-'));
  vault = new ConduitVault(path.join(dir, 'v.conduit'));
  vault.initializeWithKey(crypto.randomBytes(32));
  const openVaults = new OpenVaultRegistry<typeof vault>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault });
  state = { openVaults, authService: { getAuthState: () => ({ authMode: 'local' }) } };
  vault.createEntry({ name: 'web-01', entry_type: 'ssh', host: 'h' });
  const ref = { id: 'lin-A', name: 'Personal', kind: 'personal' as const, vault, usable: true };
  memoryId = saveMemory({ vaults: () => [ref], unopened: () => [], home: () => ({ kind: 'open' as const, ref }), openVaults: () => [ref], uses: inMemoryUses(), teamMemory: () => 'unknown' as const, person: () => null, now: () => new Date().toISOString() }, { text: 'I like short answers', about: 'you' }, { kind: 'agent', name: 'Claude' }).id;
  registerEntryHandlers();
});

afterEach(() => {
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the entry data the window receives', () => {
  it('lists no memory, so no sealed value reaches it', async () => {
    const listed = (await invoke('entry_list')) as { id: string; name: string }[];
    expect(listed.map((e) => e.name)).toEqual(['web-01']);
    expect(JSON.stringify(listed)).not.toContain('memory_text');
  });

  it('refuses a memory asked for by id', async () => {
    await expect(invoke('entry_get', { id: memoryId })).rejects.toThrow(/memory/i);
  });
});
