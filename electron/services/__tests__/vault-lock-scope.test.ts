// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { refuseIfLocked, sameVault, sessionsClosedByLock, vaultRefOf } from '../vault-lock-scope.js';
import type { SessionVault } from '../session-record.js';

const MINE: SessionVault = { kind: 'personal', vaultId: 'lin-mine' };
const OTHER: SessionVault = { kind: 'personal', vaultId: 'lin-other' };
const CLINIC: SessionVault = { kind: 'team', vaultId: 'tv-clinic' };
const OFFICE: SessionVault = { kind: 'team', vaultId: 'tv-office' };

function session(id: string, vault: SessionVault | null) {
  return { session_id: id, origin: { vault } };
}

const RECORDS = [
  session('mine-ssh', MINE),
  session('other-ssh', OTHER),
  session('clinic-rdp', CLINIC),
  session('office-web', OFFICE),
  session('local-shell', null),
];

describe('a session whose vault locked while it was connecting', () => {
  const holding = (over: object = {}) => ({ openVaults: { get: (id: string) => (id === MINE.vaultId ? { kind: 'personal' as const, lockReason: null, vault: { isUnlocked: () => true }, ...over } : null) } });

  it('stays when its vault is open, and when it is of no vault', async () => {
    const close = vi.fn();
    await refuseIfLocked(holding(), MINE, close);
    await refuseIfLocked(holding(), null, close);
    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    ['closed', holding(), OTHER],
    ['locked', holding({ vault: { isUnlocked: () => false } }), MINE],
    ['open on another device', holding({ lockReason: 'open_elsewhere' }), MINE],
    ['another kind of vault', holding({ kind: 'team' }), MINE],
  ])('is closed and refused when the vault is %s', async (_how, state, vault) => {
    const close = vi.fn();
    await expect(refuseIfLocked(state, vault, close)).rejects.toThrow('locked while this was connecting');
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('which sessions a lock closes', () => {
  it('locking a personal vault while others stay open closes only the sessions recorded against it', () => {
    const scope = sessionsClosedByLock(RECORDS, [MINE], [OTHER, CLINIC, OFFICE]);
    expect(scope).toEqual({ sessionIds: ['mine-ssh'], closeEverything: false });
  });

  it('locking a team vault closes only its sessions, not those of another team vault', () => {
    const scope = sessionsClosedByLock(RECORDS, [CLINIC], [MINE, OTHER, OFFICE]);
    expect(scope).toEqual({ sessionIds: ['clinic-rdp'], closeEverything: false });
  });

  it('a personal vault and a team vault with the same id never match each other', () => {
    const lookalike = [session('a', { kind: 'personal', vaultId: 'tv-clinic' }), session('b', { kind: 'team', vaultId: 'lin-mine' })];
    expect(sessionsClosedByLock(lookalike, [CLINIC, MINE], [{ kind: 'personal', vaultId: 'tv-clinic' }, { kind: 'team', vaultId: 'lin-mine' }]).sessionIds).toEqual([]);
  });

  it('when the last open vault locks, every session closes, including those of no vault', () => {
    expect(sessionsClosedByLock(RECORDS, [MINE], [])).toEqual({
      sessionIds: ['mine-ssh', 'other-ssh', 'clinic-rdp', 'office-web', 'local-shell'],
      closeEverything: true,
    });
  });

  it('a session recorded against a vault that is no longer open closes with any lock', () => {
    const scope = sessionsClosedByLock(RECORDS, [CLINIC], [MINE]);
    expect(scope).toEqual({ sessionIds: ['other-ssh', 'clinic-rdp', 'office-web'], closeEverything: false });
  });

  it('a session of no vault stays while another vault is open', () => {
    expect(sessionsClosedByLock([session('local-shell', null)], [MINE], [CLINIC]).sessionIds).toEqual([]);
  });

  it('locking several vaults at once closes the sessions of each', () => {
    const scope = sessionsClosedByLock(RECORDS, [MINE, CLINIC], [MINE, OTHER, CLINIC, OFFICE]);
    expect(scope).toEqual({ sessionIds: ['mine-ssh', 'clinic-rdp'], closeEverything: false });
  });

  it('a vault named both locked and still open is treated as locked', () => {
    expect(sessionsClosedByLock(RECORDS, [MINE], [MINE, CLINIC]).sessionIds).toContain('mine-ssh');
  });
});

describe('the vault an open vault records on its sessions', () => {
  it('is the vault id the registry holds it under, with its kind', () => {
    expect(vaultRefOf({ id: 'lin-mine', kind: 'personal' })).toEqual(MINE);
    expect(vaultRefOf({ id: 'tv-clinic', kind: 'team' })).toEqual(CLINIC);
  });
});

describe('two vaults are the same vault', () => {
  it('only with the same kind and the same id', () => {
    expect(sameVault(MINE, { kind: 'personal', vaultId: 'lin-mine' })).toBe(true);
    expect(sameVault(MINE, OTHER)).toBe(false);
    expect(sameVault(CLINIC, OFFICE)).toBe(false);
    expect(sameVault({ kind: 'personal', vaultId: 'x' }, { kind: 'team', vaultId: 'x' })).toBe(false);
  });

  it('never when either is none', () => {
    expect(sameVault(null, MINE)).toBe(false);
    expect(sameVault(MINE, null)).toBe(false);
    expect(sameVault(null, null)).toBe(false);
  });
});
