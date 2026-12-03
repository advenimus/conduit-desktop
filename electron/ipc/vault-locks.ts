/**
 * Locking each open vault on its own, and every open vault at once (Lock button, window close,
 * idle and screen lock). Each lock closes that vault's sessions (vault-lock-scope.ts).
 */

import type { AppState } from '../services/state.js';
import { lockPersonalVaultOf, lockPersonalVaults, type LockFlowState } from './vault-lock-flow.js';
import type { LockCause } from './vault-events.js';

export type TeamLockState = Pick<AppState, 'teamVaultManager' | 'closeSessionsOf'>;
export type LockAllState = LockFlowState & TeamLockState;
export type LockOneState = LockAllState & { readonly openVaults: Pick<AppState['openVaults'], 'get'> };

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** Closes one open team vault (default: the one in front) and its sessions. True when it was open. */
export async function lockTeamVault(state: TeamLockState, vaultId: string | null = state.teamVaultManager.getActiveVaultId()): Promise<boolean> {
  if (vaultId === null || !state.teamVaultManager.openVaultIds().includes(vaultId)) return false;
  try {
    await state.closeSessionsOf([{ kind: 'team', vaultId }]);
  } catch (err) {
    // The vault still closes: a session that fails to close must not keep the vault key in memory.
    console.error('[team-vault] closing sessions before close failed', { name: errName(err) });
  }
  state.teamVaultManager.closeTeamVault(vaultId);
  return true;
}

/** Closes every open team vault, each with its sessions. True when any was open. */
export async function lockTeamVaults(state: TeamLockState): Promise<boolean> {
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

/** Something a lock would act on: an unlocked or opening personal vault, or an open team vault. */
export function hasVaultToLock(state: Pick<LockAllState, 'vault' | 'appSync' | 'teamVaultManager'>): boolean {
  return state.vault.isUnlocked() || state.appSync.hasSession() || state.teamVaultManager.openVaultIds().length > 0;
}
