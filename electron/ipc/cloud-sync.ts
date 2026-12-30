/**
 * IPC handlers for whole-file cloud backup (named "cloud sync" in older code and channels).
 * The plan is checked on enable and on every restore; restores of the vault the sync engine
 * runs become a preview, a rollback or a new vault (backup-restore.ts).
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { AuthState } from '../services/auth/auth-service.js';
import {
  CLOUD_BACKUP_PLAN_MESSAGE,
  CLOUD_RESTORE_PLAN_MESSAGE,
  requireCloudBackupPlan,
} from '../services/vault/cloud-backup-plan.js';
import type { RestoreResult } from '../services/sync/app-sync-dto.js';
import { readSettings } from './settings.js';
import { rebuildMutationCallback } from './vault.js';
import { backupPasswordOf, parseRestoreRequest, restoreBackup, RESTORE_GENERIC_MESSAGE } from './backup-restore.js';
import {
  appRestoreHost,
  backupSnapshot,
  cloudRestoreTarget,
  downloadForRestore,
  optionalVaultName,
  requireSignedInUser,
  requireStoragePath,
  restoreTargetFor,
  vaultHasContent,
} from './backup-restore-app.js';
import { handleChannel, type ChannelOptions } from './sync-errors.js';
import type { IpcArgs } from './sync-args.js';
import { personalTarget, unlockedPersonalTarget, type PersonalTarget } from './personal-target.js';
import type { CloudSyncService } from '../services/vault/cloud-sync.js';

const RESTORE_CHANNEL_OPTIONS: ChannelOptions = { prefix: '[cloud-sync]', genericMessage: RESTORE_GENERIC_MESSAGE };
/** A whole-file cloud restore turns cloud backup back on (it was on when the backup was made). */
const CLOUD_RESTORE_HOST_OPTIONS = { enableCloudBackup: true } as const;

/** The profile read at sign-in may predate a plan change, so plan checks read it again first. */
async function reloadedAuthState(state: AppState): Promise<AuthState> {
  try {
    await state.authService.reloadProfile();
  } catch (err) {
    console.warn('[cloud-sync] Could not re-read the plan; using the last known one:', (err as Error)?.message ?? err);
  }
  return state.authService.getAuthState();
}

async function requireRestorePlan(state: AppState): Promise<{ readonly id: string }> {
  const user = requireSignedInUser(state);
  requireCloudBackupPlan(await reloadedAuthState(state), readSettings(), CLOUD_RESTORE_PLAN_MESSAGE);
  return user;
}

/** Latest cloud copy of the most recently backed-up vault: into that vault when it is open, else the default vault path. */
async function restoreLatestCloudVault(state: AppState, a: IpcArgs): Promise<RestoreResult> {
  const user = await requireRestorePlan(state);
  const request = parseRestoreRequest(a);
  const password = backupPasswordOf(request);
  const bytes = await downloadForRestore(() => state.backupAccount.cloudSync.downloadVault(password, user.id));
  const vaultPath = await restoreTargetFor(state, bytes, state.getDefaultVaultPath(), namedLineage(a));
  const host = appRestoreHost(state, CLOUD_RESTORE_HOST_OPTIONS);
  return restoreBackup(host, { bytes, vaultPath, request, source: 'cloud_vault_restore' });
}

/** One backup snapshot, into the vault it came from when open, else the recent vault with its name (or a new file of that name). */
async function restoreCloudBackup(state: AppState, a: IpcArgs): Promise<RestoreResult> {
  const user = await requireRestorePlan(state);
  const storagePath = requireStoragePath(a.storagePath, user.id);
  const vaultName = optionalVaultName(a.vaultName);
  const request = parseRestoreRequest(a);
  const password = backupPasswordOf(request);
  const bytes = await downloadForRestore(() => state.backupAccount.cloudSync.downloadBackup(storagePath, password));
  const vaultPath = await restoreTargetFor(state, bytes, cloudRestoreTarget(state, vaultName), namedLineage(a));
  const host = appRestoreHost(state, CLOUD_RESTORE_HOST_OPTIONS);
  return restoreBackup(host, { bytes, vaultPath, request, source: 'cloud_backup_restore' });
}

/** The vault the restore request names (the vault on screen): it breaks a tie between open copies of one vault. */
function namedLineage(a: IpcArgs): string | null {
  return typeof a.vaultId === 'string' && a.vaultId !== '' ? a.vaultId : null;
}

/** The cloud backup of the personal vault a call names. */
function cloudOf(state: AppState, args: unknown): CloudSyncService {
  return state.backupSlotOf(personalTarget(state, args).vault).cloudSync;
}

/** Turns cloud backup of an open vault on, in the vault and in its service. */
function startCloudBackup(state: AppState, target: PersonalTarget, userId: string, masterPassword: string): void {
  target.vault.setCloudSyncEnabled(true);
  state.backupSlotOf(target.vault).cloudSync.configure({
    userId,
    vaultId: target.vault.getVaultId(),
    masterPassword,
    vaultPath: target.path,
    enabled: true,
    snapshot: backupSnapshot(state, target.lineageId) ?? undefined,
  });
  rebuildMutationCallback(state, target.vault);
}

function stopCloudBackup(state: AppState, target: PersonalTarget): void {
  if (target.vault.isUnlocked()) target.vault.setCloudSyncEnabled(false);
  state.backupSlotOf(target.vault).cloudSync.disable();
  rebuildMutationCallback(state, target.vault);
}

export function registerCloudSyncHandlers(): void {
  const state = AppState.getInstance();

  /** Check if a cloud vault exists for the current user. */
  ipcMain.handle('cloud_vault_exists', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) return false;
    return state.backupAccount.cloudSync.hasCloudVault(authState.user.id);
  });

  /** The cloud backup state of the personal vault named; with none named (or a team vault), cloud backup is off. */
  ipcMain.handle('cloud_sync_get_state', async (_e, args: unknown) => {
    try {
      return cloudOf(state, args).getState();
    } catch {
      return state.backupAccount.cloudSync.getState();
    }
  });

  /** Enable cloud backup of the vault named: store the preference in it, configure, first upload. */
  ipcMain.handle('cloud_sync_enable', async (_e, args: unknown) => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      throw new Error('Not authenticated');
    }
    const target = unlockedPersonalTarget(state, args, 'turn on cloud backup');
    const slot = state.backupSlotOf(target.vault);
    if (!slot.currentMasterPassword) throw new Error('Vault is locked');

    // Plan gate: whole-file cloud backup is a Pro and Team feature.
    requireCloudBackupPlan(await reloadedAuthState(state), readSettings(), CLOUD_BACKUP_PLAN_MESSAGE);

    startCloudBackup(state, target, authState.user.id, slot.currentMasterPassword);

    if (vaultHasContent(target.vault)) await slot.cloudSync.syncNow();
  });

  /** Disable cloud backup of the vault named, and clear its preference. */
  ipcMain.handle('cloud_sync_disable', async (_e, args: unknown) => {
    stopCloudBackup(state, personalTarget(state, args));
  });

  /** Back up the vault named now. */
  ipcMain.handle('cloud_sync_now', async (_e, args: unknown) => {
    await cloudOf(state, args).syncNow();
  });

  /** Restore the latest cloud copy (plan checked; rollback or new vault when the engine runs it). */
  handleChannel(ipcMain, 'cloud_vault_restore', (a) => restoreLatestCloudVault(state, a), RESTORE_CHANNEL_OPTIONS);

  /**
   * Delete the cloud copy of the vault named from storage, and turn its cloud backup off. Off first: the
   * delete can wait long for an upload, and a lock meanwhile would leave the backup on, to send it all again.
   */
  ipcMain.handle('cloud_vault_delete', async (_e, args: unknown) => {
    const target = personalTarget(state, args);
    const { cloudSync } = state.backupSlotOf(target.vault);
    const wasOn = cloudSync.getState().enabled;
    const deleting = cloudSync.deleteCloudVault();
    stopCloudBackup(state, target);
    try {
      await deleting;
    } catch (err) {
      const { user } = state.authService.getAuthState();
      const password = target.vault.isUnlocked() ? state.backupSlotOf(target.vault).currentMasterPassword : null;
      if (wasOn && user && password) {
        startCloudBackup(state, target, user.id, password);
        // An edit made while the backup was off is not lost.
        state.backupSlotOf(target.vault).cloudSync.notifyMutation();
      }
      throw err;
    }
  });

  /** Versioned backup snapshots of the vault named. */
  ipcMain.handle('cloud_backup_list', async (_e, args: unknown) => {
    return cloudOf(state, args).listBackups();
  });

  /** Versioned backup snapshots of every cloud-backed vault of the account. */
  ipcMain.handle('cloud_backup_list_all', async () => {
    const authState = state.authService.getAuthState();
    if (!authState.isAuthenticated || !authState.user) {
      return [];
    }
    return state.backupAccount.cloudSync.listAllVaultBackups(authState.user.id);
  });

  /** Get the user's backup retention days from their tier. */
  ipcMain.handle('cloud_backup_get_retention', async () => {
    return state.backupAccount.cloudSync.getBackupRetentionDays();
  });

  /** Restore one backup snapshot (plan checked; rollback or new vault when the engine runs it). */
  handleChannel(ipcMain, 'cloud_backup_restore', (a) => restoreCloudBackup(state, a), RESTORE_CHANNEL_OPTIONS);
}
