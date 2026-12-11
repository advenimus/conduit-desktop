/**
 * What every personal unlock does after the vault opened: chat store,
 * recent vaults, backups, biometric key migration. Each open vault has its own backups, wired
 * when it unlocks: backups of a vault the sync engine manages read a snapshot of that vault's
 * working copy and never start the legacy file watcher; a vault opened in place keeps its own
 * watcher and reload as before. Also the access handlers the sync manager calls (soft lock,
 * open or create in place).
 */

import path from 'node:path';
import type { AppState } from '../services/state.js';
import type { VaultMutation } from '../services/vault/vault.js';
import { NetworkVaultWatcher } from '../services/vault/network-watcher.js';
import { cloudBackupPlanAllows } from '../services/vault/cloud-backup-plan.js';
import type { SnapshotWriter } from '../services/vault/backup-snapshot.js';
import { backupSnapshot } from './backup-snapshot-source.js';
import { migrateBiometricKey } from './biometric-lineage.js';
import { softLockVault } from './vault-lock-flow.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { readSettings, updateLastVaultContext, updateRecentVaults } from './settings.js';
import { personalVaultOf, type PersonalTarget } from './personal-target.js';
import { vaultBackupSetting } from './local-backup-store.js';

const WATCHER_RELOAD_DEBOUNCE_MS = 1000;
const WRITE_LOCK_RELEASE_MS = 500;
const VAULT_MISMATCH_MESSAGE = 'The vault to open is not the vault file being opened.';

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/**
 * Compose one vault's active backup listeners into its mutation callback. Call this whenever its
 * cloud or local backup is enabled or disabled, or its watcher starts.
 */
export function rebuildMutationCallback(state: AppState, vault: ConduitVault): void {
  const callbacks: ((mutation: VaultMutation) => void)[] = [];
  const { cloudSync, localBackup, vaultWatcher } = state.backupSlotOf(vault);

  if (cloudSync.getState().enabled) {
    callbacks.push(() => cloudSync.notifyMutation());
  }

  if (localBackup.getState().enabled) {
    callbacks.push(() => localBackup.notifyMutation());
  }

  vault.setOnMutation(
    callbacks.length > 0 || vaultWatcher
      ? (mutation) => {
          // Suppress file watcher during our own writes
          vaultWatcher?.setWriteLock(true);
          callbacks.forEach((cb) => cb(mutation));
          setTimeout(() => vaultWatcher?.setWriteLock(false), WRITE_LOCK_RELEASE_MS);
        }
      : null,
  );
}

/** Vaults opened in place: reload when another app rewrites the file (iCloud Drive, shares). */
function startVaultWatcher(state: AppState, vault: ConduitVault): void {
  const slot = state.backupSlotOf(vault);
  slot.vaultWatcher?.stop();

  const vaultPath = vault.getFilePath();
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;

  console.log(`[vault-watcher] Starting watcher for: ${vaultPath}`);
  slot.vaultWatcher = new NetworkVaultWatcher(vaultPath, () => {
    // iCloud sync can fire several change events in a row.
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      console.log('[vault-watcher] External change detected, reloading from disk');
      vault.reloadFromDisk();
      const win = state.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('vault:entry-changed');
      }
    }, WATCHER_RELOAD_DEBOUNCE_MS);
  });
  slot.vaultWatcher.start();
}

function ensureVaultId(vault: ConduitVault): void {
  try {
    vault.getVaultId();
  } catch (err) {
    console.warn('[vault] could not read or create the vault id', { name: errName(err) });
  }
}

/** The vault's own local backup setting: another vault's choice never turns it on or off. */
function configureLocalBackup(state: AppState, target: PersonalTarget, masterPassword: string, snapshot: SnapshotWriter | undefined): void {
  try {
    const backup = vaultBackupSetting(target);
    if (backup.enabled && backup.path) {
      state.backupSlotOf(target.vault).localBackup.configure({
        masterPassword,
        vaultId: target.vault.getVaultId(),
        vaultPath: target.path,
        enabled: true,
        backupPath: backup.path,
        retentionDays: backup.retention_days,
        snapshot,
      });
    }
  } catch (err) {
    console.warn('[vault] Failed to configure local backup:', err);
  }
}

function configureCloudBackup(state: AppState, target: PersonalTarget, masterPassword: string, snapshot: SnapshotWriter | undefined): void {
  const authState = state.authService.getAuthState();
  if (!authState.isAuthenticated || !authState.user) return;
  if (!target.vault.isCloudSyncEnabled()) return;
  const { cloudSync } = state.backupSlotOf(target.vault);
  if (!cloudBackupPlanAllows(authState, readSettings(), Date.now())) {
    console.info('[vault] cloud backup stays off: the plan does not include it');
    cloudSync.disable();
    return;
  }
  cloudSync.configure({
    userId: authState.user.id,
    vaultId: target.vault.getVaultId(),
    masterPassword,
    vaultPath: target.path,
    enabled: true,
    snapshot,
  });
}

/** After a vault unlocked, configure its own backups if enabled; other open vaults keep theirs. */
export function wireBackupServices(state: AppState, target: PersonalTarget, masterPassword: string): void {
  state.backupSlotOf(target.vault).currentMasterPassword = masterPassword;
  ensureVaultId(target.vault);
  const engine = state.appSync.isEngineManaged(target.lineageId);
  const snapshot = backupSnapshot(state, target.lineageId) ?? undefined;
  configureLocalBackup(state, target, masterPassword, snapshot);
  configureCloudBackup(state, target, masterPassword, snapshot);
  // The sync engine watches shared files itself and merges instead of reloading.
  if (!engine) startVaultWatcher(state, target.vault);
  rebuildMutationCallback(state, target.vault);
}

/**
 * Chat history is a side store keyed by the vault password: a store it cannot open (another
 * vault's password, or a password changed on another device) stays locked instead of failing
 * the unlock.
 */
function unlockChatStore(state: AppState, password: string, previousPassword: string | null): void {
  const chat = state.chatStore;
  try {
    if (!chat.exists()) chat.initialize(password);
    else chat.unlock(password);
    return;
  } catch (err) {
    if (previousPassword === null) {
      console.warn('[vault] chat store stays locked: it does not open with this vault password', { name: errName(err) });
      return;
    }
  }
  try {
    chat.unlock(previousPassword);
    chat.changePassword(previousPassword, password);
  } catch (err) {
    console.warn('[vault] chat store stays locked after the password change', { name: errName(err) });
  }
}

/** The shared tail of every personal unlock path, for the vault that just opened. */
export function completePersonalUnlock(state: AppState, password: string, lineageId: string, previousPassword: string | null = null): void {
  const target = personalVaultOf(state, lineageId);
  unlockChatStore(state, password, previousPassword);
  state.chatStoreVault = target.vault;
  updateRecentVaults(target.path);
  updateLastVaultContext('personal');
  wireBackupServices(state, target, password);
  migrateBiometricKey(target.path, lineageId);
}

function requireVaultFile(vault: ConduitVault, vaultPath: string): void {
  if (path.resolve(vault.getFilePath()) !== path.resolve(vaultPath)) {
    console.error('[vault] open in place refused: the path is not the vault being opened');
    throw new Error(VAULT_MISMATCH_MESSAGE);
  }
}

/** The handlers behind AppState.vaultAccess: each acts on the one vault the sync manager names. */
export function installVaultAccessHandlers(state: AppState): void {
  state.vaultAccess.set({
    blockAccess: (vault, reason) => vault.blockAccess(reason),
    softLock: (vault, reason) => softLockVault(state, vault, reason),
    openPrivateInPlace: async (vault, vaultPath, password) => {
      requireVaultFile(vault, vaultPath);
      vault.unlock(password);
    },
    createPrivateInPlace: async (vault, vaultPath, password) => {
      requireVaultFile(vault, vaultPath);
      vault.initialize(password);
    },
  });
}
