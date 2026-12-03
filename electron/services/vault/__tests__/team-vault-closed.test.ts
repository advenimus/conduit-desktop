// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { TeamVaultManager } = await import('../team-vault-manager.js');

type Manager = InstanceType<typeof TeamVaultManager>;

/** A manager with a team vault open, as openTeamVault leaves it. */
function withOpenVault(): { mgr: Manager; locked: () => boolean } {
  const mgr = new TeamVaultManager({} as never);
  let isLocked = false;
  (mgr as unknown as { holdOpen(v: object, id: string, n: string, t: string): void }).holdOpen({ lock: () => { isLocked = true; } }, 'team-v1', 'Clinic', 'team-1');
  return { mgr, locked: () => isLocked };
}

describe('team vault closed notice', () => {
  it('tells listeners which vault closed, after it is locked and closed', () => {
    const { mgr, locked } = withOpenVault();
    const seen: Array<[string, boolean, string[]]> = [];
    mgr.onClosed((id) => seen.push([id, locked(), mgr.openVaultIds()]));
    mgr.closeTeamVault('team-v1');
    expect(seen).toEqual([['team-v1', true, []]]);
  });

  it('says nothing when the team vault named was not open', () => {
    const mgr = new TeamVaultManager({} as never);
    const listener = vi.fn();
    mgr.onClosed(listener);
    mgr.closeTeamVault('team-v1');
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps closing when a listener throws, and still tells the others', () => {
    const { mgr } = withOpenVault();
    const after = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mgr.onClosed(() => { throw new Error('boom'); });
    mgr.onClosed(after);
    expect(() => mgr.closeTeamVault('team-v1')).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(mgr.openVaultIds()).toEqual([]);
  });
});
