/**
 * Locking personal vaults (spec 6.4, 6.6). A manual lock (tray hide, idle lock, the lock button)
 * closes the vault's sessions (every session once no other vault is open), publishes and
 * releases the lease. A soft lock (another device took the vault over) clears the key and stops
 * that vault's backups but leaves open terminals, RDP, VNC, web sessions and running commands
 * alone. Each open vault has its own backups, and a lock stops only the locked vault's. The chat
 * store follows the vault unlocked last (state.chatStoreVault) and locks with it.
 */

import type { AppState } from '../services/state.js';
import type { LockedReason } from '../services/vault-session/host.js';
import { vaultRefOf } from '../services/vault-lock-scope.js';
import { emitPersonalLocked, type LockCause } from './vault-events.js';

/** The AppState members the lock flows touch (tests pass fakes). */
export type LockFlowState = Pick<
  AppState,
  | 'vault'
  | 'chatStore'
  | 'cloudSync'
  | 'localBackup'
  | 'vaultWatcher'
  | 'appSync'
  | 'personalLockReason'
  | 'currentMasterPassword'
  | 'closeSessionsOf'
> &
  Partial<Pick<AppState, 'chatStoreVault' | 'setPersonalLockReasonOf' | 'stopBackupsOf'>>;

/** AppState's cloudSync, localBackup, vaultWatcher and currentMasterPassword are the selected vault's backups. */
export type TeardownState = Pick<LockFlowState, 'vault' | 'cloudSync' | 'localBackup' | 'vaultWatcher' | 'currentMasterPassword'> &
  Partial<Pick<AppState, 'stopBackupsOf'>>;

type PersonalVaultObject = LockFlowState['vault'];

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** On a lock of the selected vault (or before its password changes): stop its backups. */
export function teardownBackupServices(state: TeardownState): void {
  state.currentMasterPassword = null;
  state.vaultWatcher?.stop();
  state.vaultWatcher = null;
  state.cloudSync.disable();
  state.localBackup.disable();
  stopBackupsOf(state, state.vault);
}

/** One vault's backups stop; the other open vaults keep theirs. */
function stopBackupsOf(state: TeardownState, vault: PersonalVaultObject): void {
  vault.setOnMutation(null);
  state.stopBackupsOf?.(vault);
}

function chatStoreVaultOf(state: LockFlowState): PersonalVaultObject {
  return (state.chatStoreVault as PersonalVaultObject | null | undefined) ?? state.vault;
}

/** A vault that leaves stops its own backups, and the chat store if it follows that vault. */
function teardownVault(state: LockFlowState, vault: PersonalVaultObject): void {
  if (vault === state.vault) teardownBackupServices(state);
  else stopBackupsOf(state, vault);
  if (chatStoreVaultOf(state) !== vault) return;
  state.chatStore.lock();
  state.chatStoreVault = null;
}

/** Closes the sessions recorded against these personal vaults (by lineage id, their registry id). */
async function closeSessionsQuietly(state: LockFlowState, lineageIds: readonly string[]): Promise<void> {
  try {
    await state.closeSessionsOf(lineageIds.map((id) => vaultRefOf({ id, kind: 'personal' })));
  } catch (err) {
    // The vault still locks: a session that fails to close must not keep the key in memory.
    console.error('[vault] closing sessions before lock failed', { name: errName(err) });
  }
}

/**
 * Manual lock of the selected vault: sessions close, the last changes publish (3 s cap), the
 * lease is released. An unlock still in progress is cancelled and closed, and a displaced save
 * finishes first, so ConduitVault.lock() never closes the working copy under a running cycle.
 * Other open vaults stay open. True when there was something to lock.
 */
export async function lockPersonalVault(state: LockFlowState, cause: LockCause = 'other'): Promise<boolean> {
  if (!state.vault.isUnlocked() && !state.appSync.hasSelectedSession()) return false;
  const path = state.vault.getFilePath();
  const held = state.appSync.heldVaults().find((h) => h.vault === state.vault);
  await closeSessionsQuietly(state, held === undefined ? [] : [held.lineageId]);
  teardownVault(state, state.vault);
  await state.appSync.lock();
  state.vault.lock();
  state.personalLockReason = null;
  emitPersonalLocked({ cause, paths: [path] });
  return true;
}

/** Manual lock of one open personal vault by lineage id; the selected vault locks as above. */
export async function lockPersonalVaultOf(state: LockFlowState, lineageId: string, cause: LockCause = 'other'): Promise<boolean> {
  const held = state.appSync.heldVaults().find((h) => h.lineageId === lineageId);
  if (held === undefined) return false;
  if (held.vault === state.vault) return lockPersonalVault(state, cause);
  await closeSessionsQuietly(state, [lineageId]);
  teardownVault(state, held.vault as PersonalVaultObject);
  await state.appSync.lockVault(lineageId);
  emitPersonalLocked({ cause, paths: [held.path] });
  return true;
}

/** Every personal vault, and an unlock in progress. True when there was something to lock. */
export async function lockPersonalVaults(state: LockFlowState, cause: LockCause = 'other'): Promise<boolean> {
  if (!state.vault.isUnlocked() && !state.appSync.hasSession()) return false;
  const held = state.appSync.heldVaults();
  const paths = [...new Set([...held.map((h) => h.path), ...(state.vault.isUnlocked() ? [state.vault.getFilePath()] : [])])];
  await closeSessionsQuietly(state, held.map((h) => h.lineageId));
  for (const h of held) if (h.vault !== state.vault) stopBackupsOf(state, h.vault as PersonalVaultObject);
  teardownBackupServices(state);
  await state.appSync.lockAll();
  state.chatStore.lock();
  state.chatStoreVault = null;
  state.vault.lock();
  state.personalLockReason = null;
  emitPersonalLocked({ cause, paths });
  return true;
}

/** Displaced by another device: that vault's key and backups go; open sessions keep running. */
export function softLockVault(state: LockFlowState, vault: PersonalVaultObject, reason: LockedReason): void {
  teardownVault(state, vault);
  vault.lock();
  if (vault === state.vault) state.personalLockReason = reason;
  else state.setPersonalLockReasonOf?.(vault, reason);
  console.info('[vault-session] vault soft-locked; open sessions keep running', { reason });
}

/** The selected vault displaced (softLockVault of state.vault). */
export function softLockPersonalVault(state: LockFlowState, reason: LockedReason): void {
  softLockVault(state, state.vault, reason);
}
