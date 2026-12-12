/**
 * Whether a team admin allows agent trust for a team vault. The answer comes from the server's
 * team rows read as the signed-in user; until the app has read them for that account, every team
 * vault is treated as not allowed. The server lists a team's vaults only to its members, so a vault
 * missing from rows read for this account is one the account no longer reaches (gone).
 */

import type { TrustRecord } from './vault-trust-rules.js';

export type TeamTrustAnswer = 'allowed' | 'blocked' | 'gone' | 'unknown';

/**
 * Whether this account's agents may save memories in a team vault (spec M4.6): only when its vault
 * role is editor or admin and the team's switch is read and on. 'unknown' until both are read.
 */
export type TeamMemoryAnswer = 'allowed' | 'read_only' | 'off' | 'unknown';

type VaultRole = 'admin' | 'editor' | 'viewer';

export interface TeamTrustSnapshot {
  /** Team id to whether its admin allows agent trust. */
  readonly teams: ReadonlyMap<string, boolean>;
  /** Team vault id to its team id. */
  readonly vaultTeams: ReadonlyMap<string, string>;
  /** Team id to whether agents may save team memories; absent when the value was not true, false or null. */
  readonly memorySwitch: ReadonlyMap<string, boolean>;
  /** Team vault id to this account's role in it; null when the roles were not read. */
  readonly roles: ReadonlyMap<string, VaultRole> | null;
}

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '';

function rowsOf(raw: unknown[]): Record<string, unknown>[] {
  // Object() reads null and other values as an object with none of the fields.
  return raw.map((r) => Object(r) as Record<string, unknown>);
}

/**
 * The server's rows; only a literal true allows, so a team older than the setting (null) does not.
 * A reply that is not a list of rows is no answer (null): read as empty, it would end trust.
 */
export function parseTeamTrustSnapshot(teamRows: unknown, vaultRows: unknown, roleRows?: unknown): TeamTrustSnapshot | null {
  if (!Array.isArray(teamRows) || !Array.isArray(vaultRows)) return null;
  const teams = new Map<string, boolean>();
  const memorySwitch = new Map<string, boolean>();
  for (const row of rowsOf(teamRows)) {
    if (!isId(row.id)) continue;
    teams.set(row.id, row.agent_trust_allowed === true);
    // Null is a team made before the switch, which is on; anything but true, false or null is no answer.
    if (row.agent_memory_allowed === null || typeof row.agent_memory_allowed === 'boolean') memorySwitch.set(row.id, row.agent_memory_allowed !== false);
  }
  const vaultTeams = new Map<string, string>();
  for (const row of rowsOf(vaultRows)) if (isId(row.id) && isId(row.team_id)) vaultTeams.set(row.id, row.team_id);
  return { teams, vaultTeams, memorySwitch, roles: Array.isArray(roleRows) ? rolesOf(roleRows) : null };
}

const ROLES: readonly unknown[] = ['admin', 'editor', 'viewer'];

function rolesOf(raw: unknown[]): Map<string, VaultRole> {
  const roles = new Map<string, VaultRole>();
  for (const row of rowsOf(raw)) if (isId(row.team_vault_id) && ROLES.includes(row.role)) roles.set(row.team_vault_id, row.role as VaultRole);
  return roles;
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
    if (this.current === null || this.current.account !== account) return 'unknown';
    const { teams, vaultTeams } = this.current.snapshot;
    const teamId = vaultTeams.get(vaultId);
    if (teamId === undefined) return 'gone';
    const allowed = teams.get(teamId);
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

  agentMemory(account: string | null, vaultId: string): TeamMemoryAnswer {
    if (this.current === null || this.current.account !== account) return 'unknown';
    const { vaultTeams, memorySwitch, roles } = this.current.snapshot;
    const teamId = vaultTeams.get(vaultId);
    if (teamId === undefined || roles === null) return 'unknown';
    const role = roles.get(vaultId);
    if (role !== 'admin' && role !== 'editor') return 'read_only';
    const on = memorySwitch.get(teamId);
    if (on === undefined) return 'unknown';
    return on ? 'allowed' : 'off';
  }

  teamIdOf(account: string | null, vaultId: string): string | null {
    if (this.current === null || this.current.account !== account) return null;
    return this.current.snapshot.vaultTeams.get(vaultId) ?? null;
  }
}

const LOST: ReadonlySet<TeamTrustAnswer> = new Set(['blocked', 'gone']);

/** The trusted team vaults whose team admin has turned agent trust off, or that the account no longer reaches: their trust ends. */
export function teamTrustToEnd(records: readonly TrustRecord[], policy: TeamTrustPolicy, account: string | null): TrustRecord[] {
  return records.filter((r) => r.kind === 'team' && LOST.has(policy.answer(account, r.vaultId)));
}
