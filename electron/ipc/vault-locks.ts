/**
 * Locking each open vault on its own, and every open vault at once (Lock button, window close,
 * idle and screen lock). Each lock closes that vault's sessions (vault-lock-scope.ts).
 */

import type { AppState } from '../services/state.js';
import { lockPersonalVault, type LockFlowState } from './vault-lock-flow.js';
import type { LockCause } from './vault-events.js';

export type TeamLockState = Pick<AppState, 'teamVaultManager' | 'closeSessionsOf'>;
export type LockAllState = LockFlowState & TeamLockState;

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** Closes the open team vault and its sessions. True when one was open. */
export async function lockTeamVault(state: TeamLockState): Promise<boolean> {
  const vaultId = state.teamVaultManager.getActiveVaultId();
  if (vaultId === null) return false;
  try {
    await state.closeSessionsOf([{ kind: 'team', vaultId }]);
  } catch (err) {
    // The vault still closes: a session that fails to close must not keep the vault key in memory.
    console.error('[team-vault] closing sessions before close failed', { name: errName(err) });
  }
  state.teamVaultManager.closeTeamVault();
  return true;
}

/** Locks every open vault, each with its own sessions. True when anything was locked. */
export async function lockOpenVaults(state: LockAllState, cause: LockCause = 'other'): Promise<boolean> {
  const personal = await lockPersonalVault(state, cause).catch(async (err: unknown) => {
    // A personal lock that failed part way must not leave the team vault open.
    await lockTeamVault(state);
    throw err;
  });
  const team = await lockTeamVault(state);
  return personal || team;
}

/** Something a lock would act on: an unlocked or opening personal vault, or an open team vault. */
export function hasVaultToLock(state: Pick<LockAllState, 'vault' | 'appSync' | 'teamVaultManager'>): boolean {
  return state.vault.isUnlocked() || state.appSync.hasSession() || state.teamVaultManager.getActiveVaultId() !== null;
}
