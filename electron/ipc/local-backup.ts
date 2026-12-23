/**
 * IPC handlers for local folder backup of the personal vault each call names. A restore goes into
 * the vault the backup came from: one the sync engine runs becomes a preview, a rollback or a new
 * vault (backup-restore.ts); other vaults are replaced as before.
 */

import { ipcMain, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { AppState } from '../services/state.js';
import type { RestoreResult } from '../services/sync/app-sync-dto.js';
import { saveVaultBackup } from './local-backup-store.js';
import { rebuildMutationCallback } from './vault.js';
import { backupPasswordOf, parseRestoreRequest, restoreBackup, RESTORE_GENERIC_MESSAGE } from './backup-restore.js';
import { appRestoreHost, backupSnapshot, restoreTargetFor } from './backup-restore-app.js';
import { InvalidSyncRequest, requireFilePath, type IpcArgs } from './sync-args.js';
import { handleChannel } from './sync-errors.js';
import { personalTarget, unlockedPersonalTarget } from './personal-target.js';
import type { LocalBackupService } from '../services/vault/local-backup.js';

const LOCAL_BACKUP_EXTENSION = '.enc';

function requireBackupFile(v: unknown): string {
  const file = requireFilePath(v, 'backup file');
  if (!file.toLowerCase().endsWith(LOCAL_BACKUP_EXTENSION)) throw new InvalidSyncRequest('backup file');
  return file;
}

function requireRetentionDays(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new InvalidSyncRequest('retention days');
  return v;
}

/** The file a local restore goes to when no open vault is the backup's: the vault the call names, else the last vault file. */
function localRestoreFallback(state: AppState, a: IpcArgs): string {
  try {
    return personalTarget(state, a).path;
  } catch {
    return state.lastVaultFile();
  }
}

async function restoreLocalBackup(state: AppState, a: IpcArgs): Promise<RestoreResult> {
  const backupFile = requireBackupFile(a.backupFilePath);
  const request = parseRestoreRequest(a);
  const bytes = await state.backupAccount.localBackup.restoreFromLocalBackup(backupFile, backupPasswordOf(request));
  const named = typeof a.vaultId === 'string' && a.vaultId !== '' ? a.vaultId : null;
  const vaultPath = await restoreTargetFor(state, bytes, localRestoreFallback(state, a), named);
  return restoreBackup(appRestoreHost(state), { bytes, vaultPath, request, source: 'local_backup_restore' });
}

/** The local backup of the personal vault a call names. */
function localOf(state: AppState, args: unknown): LocalBackupService {
  return state.backupSlotOf(personalTarget(state, args).vault).localBackup;
}

export function registerLocalBackupHandlers(): void {
  const state = AppState.getInstance();

  /** The local backup state of the personal vault named; with none named (or a team vault), local backup is off. */
  ipcMain.handle('local_backup_get_state', async (_e, args: unknown) => {
    try {
      return localOf(state, args).getState();
    } catch {
      return state.backupAccount.localBackup.getState();
    }
  });

  /** Enable local backup of the vault named: validate path, save settings, configure, first backup. */
  ipcMain.handle('local_backup_enable', async (_e, args: { backupPath: string; vaultId?: unknown }) => {
    const target = unlockedPersonalTarget(state, args, 'turn on local backup');
    const slot = state.backupSlotOf(target.vault);
    if (!slot.currentMasterPassword) {
      throw new Error('Vault is locked');
    }

    // Validate path is writable
    const backupPath = args.backupPath;
    try {
      fs.mkdirSync(backupPath, { recursive: true });
      // Test write access
      const testFile = path.join(backupPath, '.conduit-write-test');
      fs.writeFileSync(testFile, 'test');
      fs.unlinkSync(testFile);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EACCES') {
        throw new Error('Permission denied. Cannot write to the selected folder.');
      }
      throw new Error(`Cannot write to backup folder: ${(err as Error).message}`);
    }

    const saved = saveVaultBackup(target.lineageId, { enabled: true, path: backupPath });

    slot.localBackup.configure({
      masterPassword: slot.currentMasterPassword,
      vaultId: target.vault.getVaultId(),
      vaultPath: target.path,
      enabled: true,
      backupPath,
      retentionDays: saved.retention_days,
      snapshot: backupSnapshot(state, target.lineageId) ?? undefined,
    });
    rebuildMutationCallback(state, target.vault);

    await slot.localBackup.backupNow();
  });

  /** Disable local backup of the vault named. */
  ipcMain.handle('local_backup_disable', async (_e, args: unknown) => {
    const target = personalTarget(state, args);
    saveVaultBackup(target.lineageId, { enabled: false });
    state.backupSlotOf(target.vault).localBackup.disable();
    rebuildMutationCallback(state, target.vault);
  });

  /** Back up the vault named now. */
  ipcMain.handle('local_backup_now', async (_e, args: unknown) => {
    await localOf(state, args).backupNow();
  });

  /** The backup files of the vault named. */
  ipcMain.handle('local_backup_list', async (_e, args: unknown) => {
    return localOf(state, args).listBackups();
  });

  /** Delete one backup file of the vault named. */
  ipcMain.handle('local_backup_delete', async (_e, args: { fullPath: string; vaultId?: unknown }) => {
    localOf(state, args).deleteBackup(args.fullPath);
  });

  /** Update retention days of the vault named. */
  ipcMain.handle('local_backup_update_settings', async (_e, args: {
    retentionDays?: number;
    vaultId?: unknown;
  }) => {
    const target = personalTarget(state, args);
    if (args.retentionDays !== undefined) saveVaultBackup(target.lineageId, { retention_days: requireRetentionDays(args.retentionDays) });
    state.backupSlotOf(target.vault).localBackup.updateSettings({ retentionDays: args.retentionDays });
  });

  /** Open native folder picker dialog. */
  ipcMain.handle('local_backup_select_folder', async () => {
    const win = AppState.getInstance().getMainWindow();
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select backup folder',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  /** Restore from a local backup file (rollback or new vault when the engine runs the vault). */
  handleChannel(ipcMain, 'local_backup_restore', (a) => restoreLocalBackup(state, a), {
    prefix: '[local-backup]',
    genericMessage: RESTORE_GENERIC_MESSAGE,
  });
}
