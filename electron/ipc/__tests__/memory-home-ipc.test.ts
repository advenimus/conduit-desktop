// @vitest-environment node
// The channels behind the Home card's memories: they take plain arguments and give the window opened text only.
import { afterEach, describe, expect, it } from 'vitest';
import { saveMemory } from '../../services/memory/memory-store.js';
import { makeVault, portsOf, removeVaults } from '../../services/memory/__tests__/memory-vaults.js';
import type { VaultRole } from '../../services/memory/memory-overview-model.js';
import { registerMemoryHomeHandlers, type MemoryHomeDeps } from '../memory-home.js';

afterEach(removeVaults);

function setUp(kind: 'personal' | 'team' = 'personal', role: VaultRole = 'editor') {
  const home = makeVault('Personal', kind);
  const ports = portsOf([home], undefined, { team: { [home.id]: 'allowed' } });
  const saved = saveMemory(ports, { text: 'I like short answers', about: kind === 'team' ? 'vault' : 'you' }, { kind: 'agent', name: 'Claude' });
  const handlers = new Map<string, (event: unknown, raw: unknown) => unknown>();
  const deps: MemoryHomeDeps = { ports: () => ports, roles: async () => () => role };
  registerMemoryHomeHandlers(() => deps, { handle: (channel, fn) => void handlers.set(channel, fn) });
  const call = async (channel: string, raw?: unknown) => handlers.get(channel)!({}, raw);
  return { home, saved, call };
}

describe('memory_home_list', () => {
  it('lists the recent agent memories as plain text, with no sealed value in the answer', async () => {
    const { home, saved, call } = setUp();
    const listed = (await call('memory_home_list', { limit: 5 })) as { id: string; text: string }[];
    expect(listed.map((m) => [m.id, m.text])).toEqual([[saved.id, 'I like short answers']]);
    expect(JSON.stringify(listed)).not.toContain(home.vault.getEntryMeta(saved.id).config.memory_text as string);
  });

  it('answers with the default count when the request names none, and refuses a limit that is not a number', async () => {
    const { call } = setUp();
    expect(await call('memory_home_list', undefined)).toHaveLength(1);
    await expect(call('memory_home_list', { limit: 'lots' })).rejects.toThrow(/limit/);
  });
});

describe('memory_home_undo', () => {
  it('undoes the row it names', async () => {
    const { saved, call } = setUp();
    const [row] = (await call('memory_home_list', {})) as { vault: { id: string }; at: string }[];
    await call('memory_home_undo', { vaultId: row.vault.id, memoryId: saved.id, at: row.at });
    expect(await call('memory_home_list', {})).toEqual([]);
  });

  it('refuses a team viewer, and the row stays', async () => {
    const { saved, call } = setUp('team', 'viewer');
    const [row] = (await call('memory_home_list', {})) as { vault: { id: string }; at: string }[];
    await expect(call('memory_home_undo', { vaultId: row.vault.id, memoryId: saved.id, at: row.at })).rejects.toThrow(/only read/);
    expect(await call('memory_home_list', {})).toHaveLength(1);
  });

  it('refuses a request that does not name the vault, the memory and the time', async () => {
    const { call } = setUp();
    await expect(call('memory_home_undo', { memoryId: 'x', at: 'y' })).rejects.toThrow(/vaultId/);
    await expect(call('memory_home_undo', null)).rejects.toThrow(/vaultId/);
  });
});
