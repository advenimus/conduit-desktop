// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ConduitVault } from '../vault.js';

const { TeamVaultManager } = await import('../team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');

function fakeVault(name: string) {
  const v = { name, locked: false, lock: () => void (v.locked = true) };
  return v;
}

function fakeSync() {
  const s = { stopped: false, stop: () => void (s.stopped = true) };
  return s;
}

/** The step at the end of openTeamVault that holds the opened vault. */
interface HoldProbe {
  holdOpen(vault: object, id: string, name: string | null, teamId: string, sync?: object): void;
}

function setup() {
  const registry = new OpenVaultRegistry<ConduitVault>();
  const personal = fakeVault('personal');
  registry.open({ id: 'lineage-1', kind: 'personal', vault: personal as unknown as ConduitVault });
  const released: string[] = [];
  const mgr = new TeamVaultManager({} as never, registry);
  mgr.setVaultLockService({ releaseCloudLock: async (id: string) => void released.push(id), holds: () => true } as never);
  const hold = (vault: object, id: string, name = 'Clinic', sync?: object) => (mgr as unknown as HoldProbe).holdOpen(vault, id, name, 'org-1', sync);
  return { registry, mgr, hold, released };
}

describe('several team vaults open at once', () => {
  it('an opened team vault is in the registry beside the personal vault, in front, and the getters answer for it', () => {
    const { registry, mgr, hold } = setup();
    const team = fakeVault('team');
    hold(team, 'tv-1');
    expect(registry.get('tv-1')).toEqual({ id: 'tv-1', kind: 'team', vault: team, name: 'Clinic', teamId: 'org-1', lockReason: null });
    expect(registry.list().map((o) => o.id)).toEqual(['lineage-1', 'tv-1']);
    expect(mgr.getActiveVault()).toBe(team);
    expect(mgr.getActiveVaultId()).toBe('tv-1');
    expect(mgr.getActiveVaultName()).toBe('Clinic');
    expect(mgr.getActiveTeamId()).toBe('org-1');
  });

  it('opening a second team vault keeps the first open; the getters answer for the one in front', () => {
    const { registry, mgr, hold } = setup();
    const first = fakeVault('first');
    const second = fakeVault('second');
    hold(first, 'tv-1', 'Clinic');
    hold(second, 'tv-2', 'Lab');
    expect(first.locked).toBe(false);
    expect(registry.list('team').map((o) => o.vault)).toEqual([first, second]);
    expect(mgr.openVaultIds()).toEqual(['tv-1', 'tv-2']);
    expect(mgr.getActiveVault()).toBe(second);
    registry.activate('tv-1');
    expect(mgr.getActiveVaultName()).toBe('Clinic');
    registry.activate('lineage-1');
    expect(mgr.getActiveVault()).toBeNull();
    expect(mgr.getActiveVaultId()).toBeNull();
    expect(mgr.getActiveSync()).toBeNull();
  });

  it('opening a team vault that is already open brings it to front without opening it again', async () => {
    const { registry, mgr, hold } = setup();
    const first = fakeVault('first');
    hold(first, 'tv-1');
    hold(fakeVault('second'), 'tv-2');
    await expect(mgr.openTeamVault('tv-1')).resolves.toBe(first);
    expect(registry.activeId()).toBe('tv-1');
    expect(first.locked).toBe(false);
    expect(mgr.openVaultIds()).toEqual(['tv-1', 'tv-2']);
  });

  it('two overlapping opens of the same vault: the earlier is locked and its sync stopped, the later keeps the cloud lock', () => {
    const { registry, hold, released } = setup();
    const first = fakeVault('first');
    const sync = fakeSync();
    hold(first, 'tv-1', 'Clinic', sync);
    const again = fakeVault('again');
    hold(again, 'tv-1');
    expect(first.locked).toBe(true);
    expect(sync.stopped).toBe(true);
    expect(released).toEqual([]);
    expect(registry.list('team').map((o) => o.vault)).toEqual([again]);
  });

  it('closing one team vault locks it, stops its sync, gives back its cloud lock and leaves the others open', () => {
    const { registry, mgr, hold, released } = setup();
    const first = fakeVault('first');
    const second = fakeVault('second');
    const sync = fakeSync();
    hold(first, 'tv-1', 'Clinic', sync);
    hold(second, 'tv-2');
    const closed: string[] = [];
    mgr.onClosed((id) => closed.push(id));
    mgr.closeTeamVault('tv-1');
    expect([first.locked, sync.stopped, second.locked]).toEqual([true, true, false]);
    expect(released).toEqual(['tv-1']);
    expect(closed).toEqual(['tv-1']);
    expect(registry.list().map((o) => o.id)).toEqual(['lineage-1', 'tv-2']);
    expect(mgr.getActiveVaultId()).toBe('tv-2');
  });

  it('closing with no id closes the team vault in front only; closing all closes every one', () => {
    const { registry, mgr, hold } = setup();
    const first = fakeVault('first');
    const second = fakeVault('second');
    hold(first, 'tv-1');
    hold(second, 'tv-2');
    mgr.closeTeamVault();
    expect([first.locked, second.locked]).toEqual([false, true]);
    hold(fakeVault('third'), 'tv-3');
    mgr.closeAllTeamVaults();
    expect(registry.list().map((o) => o.id)).toEqual(['lineage-1']);
    expect(first.locked).toBe(true);
  });

  it('a manager made without a registry keeps its own', () => {
    const mgr = new TeamVaultManager({} as never);
    (mgr as unknown as HoldProbe).holdOpen(fakeVault('t'), 'tv-1', null, 'org-1');
    expect(mgr.getActiveVaultId()).toBe('tv-1');
    mgr.closeTeamVault();
    expect(mgr.getActiveVaultId()).toBeNull();
  });
});
