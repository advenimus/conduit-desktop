// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { TeamVaultManager } = await import('../team-vault-manager.js');

type Manager = InstanceType<typeof TeamVaultManager>;

/** A manager with a team vault open, as openTeamVault leaves it. */
function withOpenVault(): { mgr: Manager; locked: () => boolean } {
  const mgr = new TeamVaultManager({} as never);
  let isLocked = false;
  Object.assign(mgr as unknown as Record<string, unknown>, {
    activeVault: { lock: () => { isLocked = true; } },
    activeVaultId: 'team-v1',
    activeVaultName: 'Clinic',
    activeTeamId: 'team-1',
  });
  return { mgr, locked: () => isLocked };
}

describe('team vault closed notice', () => {
  it('tells listeners after the open team vault is locked and closed', () => {
    const { mgr, locked } = withOpenVault();
    const seen: Array<[boolean, string | null]> = [];
    mgr.onClosed(() => seen.push([locked(), mgr.getActiveVaultId()]));
    mgr.closeTeamVault();
    expect(seen).toEqual([[true, null]]);
  });

  it('says nothing when no team vault was open', () => {
    const mgr = new TeamVaultManager({} as never);
    const listener = vi.fn();
    mgr.onClosed(listener);
    mgr.closeTeamVault();
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps closing when a listener throws, and still tells the others', () => {
    const { mgr } = withOpenVault();
    const after = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mgr.onClosed(() => { throw new Error('boom'); });
    mgr.onClosed(after);
    expect(() => mgr.closeTeamVault()).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(mgr.getActiveVaultId()).toBeNull();
  });
});
