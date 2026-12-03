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
import type { PersonalVaultObject } from '../services/sync/app-sync-manager.js';
import { vaultRefOf } from '../services/vault-lock-scope.js';
import { emitPersonalLocked, type LockCause } from './vault-events.js';

/** The AppState members the lock flows touch (tests pass fakes). */
export type LockFlowState = Pick<AppState, 'chatStore' | 'chatStoreVault' | 'appSync' | 'closeSessionsOf' | 'setPersonalLockReasonOf' | 'stopBackupsOf'>;

type Vault = PersonalVaultObject & { setOnMutation(cb: null): void };

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** A vault that leaves stops its own backups, and the chat store if it follows that vault. */
function teardownVault(state: LockFlowState, vault: Vault): void {
  vault.setOnMutation(null);
  state.stopBackupsOf(vault as never);
  if (state.chatStoreVault !== vault) return;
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
 * Manual lock of one open personal vault by lineage id: its sessions close, the last changes
 * publish (3 s cap), the lease is released, and a displaced save finishes first. Other open
 * vaults stay open. True when it was open.
 */
export async function lockPersonalVaultOf(state: LockFlowState, lineageId: string, cause: LockCause = 'other'): Promise<boolean> {
  const held = state.appSync.heldVaults().find((h) => h.lineageId === lineageId);
  if (held === undefined) return false;
  await closeSessionsQuietly(state, [lineageId]);
  teardownVault(state, held.vault as Vault);
  await state.appSync.lockVault(lineageId);
  emitPersonalLocked({ cause, paths: [held.path] });
  return true;
}

/** Every personal vault, and an unlock in progress. True when there was something to lock. */
export async function lockPersonalVaults(state: LockFlowState, cause: LockCause = 'other'): Promise<boolean> {
  if (!state.appSync.hasSession()) return false;
  const held = state.appSync.heldVaults();
  await closeSessionsQuietly(state, held.map((h) => h.lineageId));
  for (const h of held) teardownVault(state, h.vault as Vault);
  await state.appSync.lockAll();
  state.chatStore.lock();
  state.chatStoreVault = null;
  emitPersonalLocked({ cause, paths: [...new Set(held.map((h) => h.path))] });
  return true;
}

/** Displaced by another device: that vault's key and backups go; open sessions keep running. */
export function softLockVault(state: LockFlowState, vault: Vault, reason: LockedReason): void {
  teardownVault(state, vault);
  vault.lock();
  state.setPersonalLockReasonOf(vault, reason);
  console.info('[vault-session] vault soft-locked; open sessions keep running', { reason });
}
