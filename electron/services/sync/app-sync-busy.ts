/**
 * The busy count each open personal vault reports with its heartbeat. The server adds up the
 * counts of a device's vaults, so each vault reports only the sessions and jobs recorded against
 * it, and the vault opened first also carries the rest of the device (sessions of no vault, of a
 * team vault, or not recorded), so the sum stays the device's total.
 */

import type { BusyReport } from '../vault-session/host.js';
import type { SessionVault } from '../session-record.js';
import { sameVault } from '../vault-lock-scope.js';

export interface BusyVault {
  /** The lease's vault key (lineage id). */
  readonly key: string;
  /** How sessions record this vault. */
  readonly ref: SessionVault;
}

export interface BusyRecord {
  readonly vault: SessionVault | null;
  /** Counted as a job as well as a session (see SessionRegistry.jobCount). */
  readonly job: boolean;
}

const NONE: BusyReport = Object.freeze({ sessions: 0, jobs: 0 });

function recordedAgainst(vault: BusyVault, records: readonly BusyRecord[]): BusyReport {
  const mine = records.filter((r) => sameVault(r.vault, vault.ref));
  return { sessions: mine.length, jobs: mine.filter((r) => r.job).length };
}

/** `vaults` in the order they were opened. */
export function busyShare(vaultKey: string, total: BusyReport, vaults: readonly BusyVault[], records: readonly BusyRecord[]): BusyReport {
  if (vaults.length === 0) return total;
  const index = vaults.findIndex((v) => v.key === vaultKey);
  if (index < 0) return NONE;
  if (index > 0) return recordedAgainst(vaults[index], records);
  const others = vaults.slice(1).map((v) => recordedAgainst(v, records));
  const sum = (pick: (b: BusyReport) => number): number => others.reduce((n, b) => n + pick(b), 0);
  return {
    sessions: Math.max(0, total.sessions - sum((b) => b.sessions)),
    jobs: Math.max(0, total.jobs - sum((b) => b.jobs)),
  };
}
