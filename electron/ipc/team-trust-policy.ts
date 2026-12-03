/**
 * Whether a team admin allows agent trust for a team vault. The answer comes from the server's
 * team rows read as the signed-in user; until the app has read them for that account, every team
 * vault is treated as not allowed.
 */

import type { TrustRecord } from './vault-trust-rules.js';

export type TeamTrustAnswer = 'allowed' | 'blocked' | 'unknown';

export interface TeamTrustSnapshot {
  /** Team id to whether its admin allows agent trust. */
  readonly teams: ReadonlyMap<string, boolean>;
  /** Team vault id to its team id. */
  readonly vaultTeams: ReadonlyMap<string, string>;
}

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '';

function rowsOf(raw: unknown): Record<string, unknown>[] {
  // Object() reads null and other values as an object with none of the fields.
  return Array.isArray(raw) ? raw.map((r) => Object(r) as Record<string, unknown>) : [];
}

/** The server's rows; only a literal true allows, so a team older than the setting (null) does not. */
export function parseTeamTrustSnapshot(teamRows: unknown, vaultRows: unknown): TeamTrustSnapshot {
  const teams = new Map<string, boolean>();
  for (const row of rowsOf(teamRows)) if (isId(row.id)) teams.set(row.id, row.agent_trust_allowed === true);
  const vaultTeams = new Map<string, string>();
  for (const row of rowsOf(vaultRows)) if (isId(row.id) && isId(row.team_id)) vaultTeams.set(row.id, row.team_id);
  return { teams, vaultTeams };
}

export class TeamTrustPolicy {
  private current: { readonly account: string; readonly snapshot: TeamTrustSnapshot } | null = null;

  set(account: string, snapshot: TeamTrustSnapshot): void {
    this.current = { account, snapshot };
  }

  clear(): void {
    this.current = null;
  }

  answer(account: string | null, vaultId: string): TeamTrustAnswer {
    if (this.current === null || account === null || this.current.account !== account) return 'unknown';
    const { teams, vaultTeams } = this.current.snapshot;
    const teamId = vaultTeams.get(vaultId);
    const allowed = teamId === undefined ? undefined : teams.get(teamId);
    if (allowed === undefined) return 'unknown';
    return allowed ? 'allowed' : 'blocked';
  }

  allowed(account: string | null, vaultId: string): boolean {
    return this.answer(account, vaultId) === 'allowed';
  }

  /** Every team vault the rows list whose team allows agent trust. */
  allowedVaultIds(account: string | null): string[] {
    if (this.current === null) return [];
    return [...this.current.snapshot.vaultTeams.keys()].filter((id) => this.allowed(account, id));
  }

  teamIdOf(account: string | null, vaultId: string): string | null {
    if (this.current === null || account === null || this.current.account !== account) return null;
    return this.current.snapshot.vaultTeams.get(vaultId) ?? null;
  }
}

/** The trusted team vaults whose team admin has turned agent trust off: their trust ends. */
export function teamTrustToEnd(records: readonly TrustRecord[], policy: TeamTrustPolicy, account: string | null): TrustRecord[] {
  return records.filter((r) => r.kind === 'team' && policy.answer(account, r.vaultId) === 'blocked');
}
