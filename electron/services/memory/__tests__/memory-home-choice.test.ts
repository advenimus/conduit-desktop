// @vitest-environment node
// The memory home the user picks in Settings, Memory: personal vaults only, kept per computer, and ahead of the default.
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../../open-vaults.js';
import { appMemoryPorts } from '../app-memory.js';
import { memoryHomeOf, parseMemoryHome } from '../default-home.js';
import { inMemoryUses } from '../memory-uses.js';
import { MemoryError } from '../memory-store.js';
import { chooseMemoryHome, memoryHomeView } from '../memory-home-choice.js';

const NO_TEAM = { agentMemory: () => 'unknown' as const, person: () => null };

const fakeVault = (file: string) => ({ getFilePath: () => file, isUnlocked: () => true });

function registry() {
  const open = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  open.open({ id: 'lin-a', kind: 'personal', vault: fakeVault('/vaults/A.conduit') });
  open.open({ id: 'lin-b', kind: 'personal', vault: fakeVault('/vaults/B.conduit') });
  open.open({ id: 'tv-1', kind: 'team', vault: fakeVault(''), name: 'Acme Ops', teamId: 't1' });
  return open;
}

describe('the chosen memory home', () => {
  it('wins over the startup vault and the recent vault, and the default is used until one is chosen', () => {
    const startup = [{ kind: 'personal' as const, path: '/vaults/A.conduit', lineageId: 'lin-a' }];
    const chosen = { path: '/vaults/B.conduit', lineageId: 'lin-b' };

    expect(memoryHomeOf({ chosen, startup, recent: [] })).toEqual(chosen);
    expect(memoryHomeOf({ chosen: null, startup, recent: [] })).toEqual({ path: '/vaults/A.conduit', lineageId: 'lin-a' });
  });

  it('is read from the settings file only when it names a file, and ignores anything else', () => {
    expect(parseMemoryHome({ path: '/vaults/B.conduit', lineageId: 'lin-b' })).toEqual({ path: '/vaults/B.conduit', lineageId: 'lin-b' });
    expect(parseMemoryHome({ path: '/vaults/B.conduit' })).toEqual({ path: '/vaults/B.conduit', lineageId: null });
    for (const bad of [null, undefined, 'B', 3, {}, { path: '' }, { path: 7 }, []]) expect(parseMemoryHome(bad)).toBeNull();
  });
});

describe('picking the memory home', () => {
  it('offers the open personal vaults and never a team vault, and says which one is the home now', () => {
    const view = memoryHomeView(appMemoryPorts(registry(), null, () => ({ path: '/vaults/B.conduit', lineageId: 'lin-b' }), inMemoryUses(), NO_TEAM), true);

    expect(view.choices).toEqual([{ id: 'lin-a', name: 'A' }, { id: 'lin-b', name: 'B' }]);
    expect(view.current).toEqual({ id: 'lin-b', name: 'B', open: true });
    expect(view.chosen).toBe(true);
  });

  it('names a home that is not open, and has none to name when there is no personal vault', () => {
    const closed = memoryHomeView(appMemoryPorts(registry(), null, () => ({ path: '/vaults/Gone.conduit', lineageId: 'lin-gone' }), inMemoryUses(), NO_TEAM), false);
    expect(closed.current).toEqual({ id: 'lin-gone', name: 'Gone', open: false });
    expect(memoryHomeView(appMemoryPorts(new OpenVaultRegistry(), null, () => null, inMemoryUses(), NO_TEAM), false)).toEqual({ choices: [], current: null, chosen: false });
  });

  it('keeps the vault the user picks as a file and a lineage, and a pick of none goes back to the default', () => {
    const open = registry();
    expect(chooseMemoryHome(open, 'lin-b')).toEqual({ path: '/vaults/B.conduit', lineageId: 'lin-b' });
    expect(chooseMemoryHome(open, null)).toBeNull();
  });

  it('refuses a team vault and a vault that is not open', () => {
    const open = registry();
    for (const id of ['tv-1', 'lin-gone']) {
      expect(() => chooseMemoryHome(open, id)).toThrow(MemoryError);
    }
    expect(() => chooseMemoryHome(open, 'tv-1')).toThrow(/personal vault/);
  });
});
