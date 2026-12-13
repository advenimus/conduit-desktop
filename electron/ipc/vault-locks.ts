/**
 * Locking each open vault on its own, every open vault at once (Lock button, sign-out), and every
 * vault that is not trusted when the user steps away (window close, idle and screen lock). Each lock
 * closes that vault's sessions (vault-lock-scope.ts).
 */

import type { AppState } from '../services/state.js';
import { lockPersonalVaultOf, lockPersonalVaults, type LockFlowState } from './vault-lock-flow.js';
import { emitVaultsLocking, type LockCause } from './vault-events.js';
import { planAwayLock, type AwayLockPlan, type TrustPolicy } from './trusted-stay-open.js';
import type { SessionVault } from '../services/session-record.js';

export type TeamLockState = Pick<AppState, 'teamVaultManager' | 'closeSessionsOf'>;
export type LockAllState = LockFlowState & TeamLockState;
export type LockOneState = LockAllState & { readonly openVaults: Pick<AppState['openVaults'], 'get'> };

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** Closes one open team vault and its sessions. True when it was open. */
export async function lockTeamVault(state: TeamLockState, vaultId: string): Promise<boolean> {
  if (!state.teamVaultManager.openVaultIds().includes(vaultId)) return false;
  const vaults = [{ kind: 'team' as const, vaultId }];
  emitVaultsLocking({ vaults, cause: 'locked' });
  try {
    await state.closeSessionsOf(vaults);
  } catch (err) {
    // The vault still closes: a session that fails to close must not keep the vault key in memory.
    console.error('[team-vault] closing sessions before close failed', { name: errName(err) });
  }
  state.teamVaultManager.closeTeamVault(vaultId);
  return true;
}

/** Closes every open team vault, each with its sessions, and stops every team vault still opening. True when any was open. */
export async function lockTeamVaults(state: TeamLockState): Promise<boolean> {
  state.teamVaultManager.cancelOpening();
  let locked = false;
  for (const id of state.teamVaultManager.openVaultIds()) locked = (await lockTeamVault(state, id)) || locked;
  return locked;
}

/** Locks every open vault, each with its own sessions. True when anything was locked. */
export async function lockOpenVaults(state: LockAllState, cause: LockCause = 'other'): Promise<boolean> {
  const personal = await lockPersonalVaults(state, cause).catch(async (err: unknown) => {
    // A personal lock that failed part way must not leave the team vaults open.
    await lockTeamVaults(state);
    throw err;
  });
  const team = await lockTeamVaults(state);
  return personal || team;
}

/** Locks one open vault by its id (lineage id or team vault id); the others stay open. */
export async function lockOneVault(state: LockOneState, vaultId: string, cause: LockCause = 'other'): Promise<boolean> {
  const open = state.openVaults.get(vaultId);
  if (open === null) return false;
  if (open.kind === 'team') return lockTeamVault(state, vaultId);
  return lockPersonalVaultOf(state, vaultId, cause);
}

/** Every vault a lock would act on now, personal then team, in the order opened. */
function heldVaults(state: LockAllState): SessionVault[] {
  return [
    ...state.appSync.heldVaults().map((h) => ({ kind: 'personal' as const, vaultId: h.lineageId })),
    ...state.teamVaultManager.openVaultIds().map((vaultId) => ({ kind: 'team' as const, vaultId })),
  ];
}

export interface AwayLockResult {
  /** Something locked. */
  readonly locked: boolean;
  /** Trusted vaults that stayed open. */
  readonly keptOpen: number;
}

async function lockEach(state: LockAllState, plan: AwayLockPlan, cause: LockCause): Promise<boolean> {
  // A vault still opening is not trusted yet: it stops, as the lock of every vault would stop it.
  state.teamVaultManager.cancelOpening();
  const opening = state.appSync.isOpening();
  if (opening) await state.appSync.cancelOpening();
  let locked = opening;
  const failures: unknown[] = [];
  for (const v of plan.lock) {
    try {
      locked = (v.kind === 'team' ? await lockTeamVault(state, v.vaultId) : await lockPersonalVaultOf(state, v.vaultId, cause)) || locked;
    } catch (err) {
      // One vault that fails to lock must not leave the other untrusted vaults open.
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
  return locked;
}

/**
 * The window closed, the screen locked or the idle timer ran out: every vault that is not trusted
 * locks as it does today, and trusted vaults stay open for agents.
 */
export async function lockWhenAway(state: LockAllState, policy: TrustPolicy, cause: LockCause): Promise<AwayLockResult> {
  const plan = planAwayLock(heldVaults(state), policy);
  if (plan.keep.length === 0) return { locked: await lockOpenVaults(state, cause), keptOpen: 0 };
  return { locked: await lockEach(state, plan, cause), keptOpen: plan.keep.length };
}

/** Something lockWhenAway would lock: an untrusted open vault, or a vault still opening. */
export function hasVaultToLockWhenAway(state: LockAllState, policy: TrustPolicy): boolean {
  return state.appSync.isOpening() || planAwayLock(heldVaults(state), policy).lock.length > 0;
}
