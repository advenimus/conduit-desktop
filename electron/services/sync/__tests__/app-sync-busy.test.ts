// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { busyShare, type BusyRecord, type BusyVault } from '../app-sync-busy.js';

const A: BusyVault = { key: 'lineage-a', ref: { kind: 'personal', vaultId: 'lineage-a' } };
const B: BusyVault = { key: 'lineage-b', ref: { kind: 'personal', vaultId: 'lineage-b' } };
const C: BusyVault = { key: 'lineage-c', ref: { kind: 'personal', vaultId: 'lineage-c' } };

function rec(lineageId: string | null, job = false): BusyRecord {
  return { vault: lineageId === null ? null : { kind: 'personal', vaultId: lineageId }, job };
}

const team = (job = false): BusyRecord => ({ vault: { kind: 'team', vaultId: 'tv-1' }, job });

describe('busyShare (busy reported per vault)', () => {
  it('with one vault open it reports the whole device, as before', () => {
    const records = [rec('lineage-a'), rec(null), team(true)];
    expect(busyShare('lineage-a', { sessions: 5, jobs: 2 }, [A], records)).toEqual({ sessions: 5, jobs: 2 });
  });

  it('counts only the sessions and jobs recorded against each other vault, so the device total is not multiplied', () => {
    const total = { sessions: 6, jobs: 3 };
    const records = [rec('lineage-a'), rec('lineage-b', true), rec('lineage-b'), rec('lineage-c', true), rec(null), team()];
    const shares = [A, B, C].map((v) => busyShare(v.key, total, [A, B, C], records));
    expect(shares).toEqual([
      { sessions: 3, jobs: 1 },
      { sessions: 2, jobs: 1 },
      { sessions: 1, jobs: 1 },
    ]);
    expect(shares.reduce((n, s) => n + s.sessions, 0)).toBe(total.sessions);
    expect(shares.reduce((n, s) => n + s.jobs, 0)).toBe(total.jobs);
  });

  it('the first vault opened carries what belongs to no open vault, and never goes below zero', () => {
    const records = [rec('lineage-b'), rec('lineage-b'), rec('lineage-b', true)];
    expect(busyShare('lineage-a', { sessions: 1, jobs: 0 }, [A, B], records)).toEqual({ sessions: 0, jobs: 0 });
    expect(busyShare('lineage-b', { sessions: 1, jobs: 0 }, [A, B], records)).toEqual({ sessions: 3, jobs: 1 });
  });

  it('a vault not held yet (still opening) reports nothing while other vaults are open, and the device when none is', () => {
    expect(busyShare('lineage-c', { sessions: 4, jobs: 1 }, [A, B], [rec('lineage-c')])).toEqual({ sessions: 0, jobs: 0 });
    expect(busyShare('lineage-z', { sessions: 4, jobs: 1 }, [], [])).toEqual({ sessions: 4, jobs: 1 });
  });
});
