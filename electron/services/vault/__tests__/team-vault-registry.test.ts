// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ConduitVault } from '../vault.js';

const { TeamVaultManager } = await import('../team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');

function fakeVault(name: string) {
  const v = { name, locked: false, lock: () => void (v.locked = true) };
  return v;
}

/** The step at the end of openTeamVault that takes the single team slot. */
interface HoldProbe {
  holdOpen(vault: object, id: string, name: string | null, teamId: string): void;
}

function setup() {
  const registry = new OpenVaultRegistry<ConduitVault>();
  const personal = fakeVault('personal');
  registry.open({ id: 'lineage-1', kind: 'personal', vault: personal as unknown as ConduitVault });
  const mgr = new TeamVaultManager({} as never, registry);
  const hold = (vault: object, id: string) => (mgr as unknown as HoldProbe).holdOpen(vault, id, 'Clinic', 'org-1');
  return { registry, mgr, hold };
}

describe('the team vault slot keeps the open-vault registry in step', () => {
  it('an opened team vault is in the registry beside the personal vault, and the getters are unchanged', () => {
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

  it('two opens that overlapped: the later one takes the slot and the registry, as before', () => {
    const { registry, mgr, hold } = setup();
    const first = fakeVault('first');
    const second = fakeVault('second');
    hold(first, 'tv-1');
    hold(second, 'tv-2');
    expect(mgr.getActiveVault()).toBe(second);
    expect(registry.list('team').map((o) => o.vault)).toEqual([second]);
    const again = fakeVault('again');
    hold(again, 'tv-2');
    expect(registry.list('team').map((o) => o.vault)).toEqual([again]);
  });

  it('closing locks the team vault and removes only it from the registry', () => {
    const { registry, mgr, hold } = setup();
    const team = fakeVault('team');
    hold(team, 'tv-1');
    mgr.closeTeamVault();
    expect(team.locked).toBe(true);
    expect(registry.get('tv-1')).toBeNull();
    expect(registry.list().map((o) => o.id)).toEqual(['lineage-1']);
    expect(mgr.getActiveVault()).toBeNull();
  });

  it('a manager made without a registry keeps its own', () => {
    const mgr = new TeamVaultManager({} as never);
    (mgr as unknown as HoldProbe).holdOpen(fakeVault('t'), 'tv-1', null, 'org-1');
    expect(mgr.getActiveVaultId()).toBe('tv-1');
    mgr.closeTeamVault();
    expect(mgr.getActiveVaultId()).toBeNull();
  });
});
