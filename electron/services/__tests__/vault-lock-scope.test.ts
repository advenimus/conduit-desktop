// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sessionsClosedByLock, vaultRefOf } from '../vault-lock-scope.js';
import type { SessionVault } from '../session-record.js';

const MINE: SessionVault = { kind: 'personal', path: '/vaults/mine.conduit' };
const OTHER: SessionVault = { kind: 'personal', path: '/vaults/other.conduit' };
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

describe('which sessions a lock closes', () => {
  it('locking a personal vault while others stay open closes only the sessions recorded against it', () => {
    const scope = sessionsClosedByLock(RECORDS, [MINE], [OTHER, CLINIC, OFFICE]);
    expect(scope).toEqual({ sessionIds: ['mine-ssh'], closeEverything: false });
  });

  it('locking a team vault closes only its sessions, not those of another team vault', () => {
    const scope = sessionsClosedByLock(RECORDS, [CLINIC], [MINE, OTHER, OFFICE]);
    expect(scope).toEqual({ sessionIds: ['clinic-rdp'], closeEverything: false });
  });

  it('a personal path and a team id never match each other', () => {
    const lookalike = [session('a', { kind: 'personal', path: 'tv-clinic' }), session('b', { kind: 'team', vaultId: '/vaults/mine.conduit' })];
    expect(sessionsClosedByLock(lookalike, [CLINIC, MINE], [{ kind: 'personal', path: 'tv-clinic' }, { kind: 'team', vaultId: '/vaults/mine.conduit' }]).sessionIds).toEqual([]);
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
  it('a personal vault is known by its file, a team vault by its id', () => {
    const file = { getFilePath: () => '/vaults/mine.conduit' };
    expect(vaultRefOf({ id: 'lineage-1', kind: 'personal', vault: file })).toEqual(MINE);
    expect(vaultRefOf({ id: 'tv-clinic', kind: 'team', vault: file })).toEqual(CLINIC);
  });
});
