/**
 * How the desktop learns a team admin's agent trust setting and "Agents can save team memories"
 * switch: it reads the team rows the signed-in user can see (the settings), the team vault rows
 * (which team each vault belongs to) and the user's own vault roles. It reads
 * them at start, when the account changes, when a team vault opens, before a grant, when Settings,
 * Team opens, and every few minutes while a team vault is trusted or open. A read that fails keeps
 * the last answer; until one works for this account, every team vault is not allowed. A read that
 * works and no longer lists a trusted team vault means the account left the team or was removed.
 */

import { parseTeamTrustSnapshot, TeamTrustPolicy, teamTrustToEnd, type TeamMemoryAnswer, type TeamTrustAnswer } from './team-trust-policy.js';
import type { TrustRecord } from './vault-trust-rules.js';

export const TEAM_TRUST_CHECK_EVERY_MS = 5 * 60_000;

export interface TeamTrustDeps {
  account(): string | null;
  /**
   * The team rows (id, agent_trust_allowed, agent_memory_allowed) and team vault rows (id, team_id)
   * the account can see, and its own team vault memberships (team_vault_id, role).
   */
  readRows(): Promise<{ readonly teams: unknown; readonly vaults: unknown; readonly roles?: unknown }>;
}

export interface TeamTrust {
  answer(vaultId: string): TeamTrustAnswer;
  allowed(vaultId: string): boolean;
  allowedVaultIds(): string[];
  teamIdOf(vaultId: string): string | null;
  /** Whether this account's agents may save team memories in the vault (the team switch and the vault role). */
  agentMemory(vaultId: string): TeamMemoryAnswer;
  /** The trusted team vaults whose team admin turned agent trust off, or that the account no longer reaches. */
  lost(records: readonly TrustRecord[]): TrustRecord[];
  /** True when the rows were read for the account still signed in. */
  refresh(): Promise<boolean>;
  onRefreshed(cb: () => void): void;
}

const errName = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

export function createTeamTrust(deps: TeamTrustDeps): TeamTrust {
  const policy = new TeamTrustPolicy();
  const listeners: (() => void)[] = [];
  let latest = 0;
  const read = async (): Promise<boolean> => {
    const account = deps.account();
    if (account === null) {
      policy.clear();
      return false;
    }
    const mine = ++latest;
    const rows = await deps.readRows();
    if (deps.account() !== account || mine !== latest) return false;
    const snapshot = parseTeamTrustSnapshot(rows.teams, rows.vaults, rows.roles);
    if (snapshot === null) throw new Error('the reply held no rows');
    policy.set(account, snapshot);
    for (const cb of listeners) {
      try {
        cb();
      } catch (err) {
        console.error('[team-trust] a listener failed', { name: errName(err) });
      }
    }
    return true;
  };
  // Callers start a check and move on, so a check never rejects: a failure keeps the last answer.
  const refresh = async (): Promise<boolean> => {
    try {
      return await read();
    } catch (err) {
      console.warn('[team-trust] reading the team agent trust setting failed', { name: errName(err) });
      return false;
    }
  };
  return {
    answer: (vaultId) => policy.answer(deps.account(), vaultId),
    allowed: (vaultId) => policy.allowed(deps.account(), vaultId),
    allowedVaultIds: () => policy.allowedVaultIds(deps.account()),
    teamIdOf: (vaultId) => policy.teamIdOf(deps.account(), vaultId),
    agentMemory: (vaultId) => policy.agentMemory(deps.account(), vaultId),
    lost: (records) => teamTrustToEnd(records, policy, deps.account()),
    refresh,
    onRefreshed: (cb) => {
      listeners.push(cb);
    },
  };
}

export interface TeamTrustWatchDeps {
  refresh(): Promise<boolean>;
  /** A team vault is trusted or open here. */
  needed(): boolean;
  onAccountChange(cb: () => void): void;
}

/** Starts the checks; returns the stop function. */
export function startTeamTrustWatch(deps: TeamTrustWatchDeps): () => void {
  let running = true;
  const check = (): void => {
    if (running) void deps.refresh();
  };
  check();
  deps.onAccountChange(check);
  const timer = setInterval(() => {
    if (deps.needed()) check();
  }, TEAM_TRUST_CHECK_EVERY_MS);
  timer.unref?.();
  return () => {
    running = false;
    clearInterval(timer);
  };
}
