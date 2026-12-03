/**
 * IPC handlers for the credential vault.
 *
 * Supports both the new unified vault and legacy credential operations. The personal-vault
 * lifecycle (unlock paths, lock, rename, password change) lives in vault-unlock.ts,
 * vault-manage.ts, vault-wiring.ts and vault-lock-flow.ts; this module registers them.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ipcMain, dialog } from 'electron';
import { namedVault } from './named-vault.js';
import { requireVaultPathArg } from './vault-unlock.js';
import { AppState } from '../services/state.js';
import { completePersonalUnlock, installVaultAccessHandlers } from './vault-wiring.js';
import { lockOpenVaults, lockWhenAway, type AwayLockResult } from './vault-locks.js';
import { trustPolicy } from './vault-trust.js';
import type { LockCause } from './vault-events.js';
import { registerPersonalUnlockHandlers } from './vault-unlock.js';
import { registerVaultManageHandlers } from './vault-manage.js';
import { registerCredentialHandlers } from './credential.js';

export { rebuildMutationCallback, wireBackupServices } from './vault-wiring.js';

/**
 * Lock every open vault from the main process: each vault's sessions close, the personal vault's
 * changes publish and its lease is released, the team vault closes. True when anything was locked.
 */
export async function lockVaultFromMain(cause: LockCause = 'other'): Promise<boolean> {
  return lockOpenVaults(AppState.getInstance(), cause);
}

/** The window closed, the screen locked or the idle timer ran out: trusted vaults stay open. */
export async function lockWhenAwayFromMain(cause: LockCause = 'other'): Promise<AwayLockResult> {
  return lockWhenAway(AppState.getInstance(), trustPolicy(), cause);
}

/** The shared tail of every personal unlock: chat store, recent vaults, backups, biometric key. */
export async function finishPersonalUnlock(password: string, lineageId: string): Promise<void> {
  completePersonalUnlock(AppState.getInstance(), password, lineageId);
}

export function registerVaultHandlers(): void {
  const state = AppState.getInstance();
  installVaultAccessHandlers(state);

  // ── Vault lifecycle ──────────────────────────────────────────────

  registerPersonalUnlockHandlers(state);
  registerVaultManageHandlers(state);

  ipcMain.handle('vault_lock', async () => {
    await lockVaultFromMain();
  });

  // The vault file named is open here and unlocked.
  ipcMain.handle('vault_is_unlocked', async (_e, args) => {
    const held = state.appSync.heldForPath(requireVaultPathArg(args));
    return held !== null && held.vault.isUnlocked();
  });

  ipcMain.handle('vault_exists', async (_e, args) => {
    return fs.existsSync(requireVaultPathArg(args));
  });

  ipcMain.handle('vault_save', async (_e, args) => {
    namedVault(state, (args as { vaultId?: unknown } | null | undefined)?.vaultId).vault.save();
  });

  // ── New vault management ─────────────────────────────────────────

  /** The vault file the unlock screen shows first: the one last opened, else the default file. */
  ipcMain.handle('vault_get_path', async () => {
    return state.lastVaultFile();
  });

  ipcMain.handle('vault_pick_file', async (_e, args: { mode: 'open' | 'save'; defaultDir?: unknown }) => {
    const win = AppState.getInstance().getMainWindow() ?? null;
    if (args.mode === 'save') {
      // "Make my own copy" opens next to the original so the copy syncs like it did.
      const dir = typeof args.defaultDir === 'string' && path.isAbsolute(args.defaultDir) ? args.defaultDir : null;
      const result = await dialog.showSaveDialog(win!, {
        title: 'Create New Vault',
        defaultPath: dir === null ? 'my-vault.conduit' : path.join(dir, 'my-vault.conduit'),
        filters: [{ name: 'Conduit Vault', extensions: ['conduit'] }],
      });
      return result.canceled ? null : result.filePath;
    } else {
      const result = await dialog.showOpenDialog(win!, {
        title: 'Open Vault',
        filters: [{ name: 'Conduit Vault', extensions: ['conduit'] }],
        properties: ['openFile'],
      });
      return result.canceled ? null : result.filePaths[0];
    }
  });

  // ── Migration ──────────────────────────────────────────────────

  ipcMain.handle('check_legacy_vault_exists', async () => {
    return state.hasLegacyVault();
  });

  registerCredentialHandlers(state);

  // ── TOTP QR decoding ────────────────────────────────────────────

  ipcMain.handle('totp_pick_qr_image', async () => {
    const win = AppState.getInstance().getMainWindow() ?? null;
    const result = await dialog.showOpenDialog(win!, {
      title: 'Select QR Code Image',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }],
      properties: ['openFile'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('totp_decode_qr', async (_e, args: { filePath: string }) => {
    const { decodeQrImage } = await import('../services/vault/totp-qr.js');
    return decodeQrImage(args.filePath);
  });

  // ── Vault locking (Pro plan) ─────────────────────────────────────

  ipcMain.handle('vault_lock_acquire', async (_e, args: { vaultId: string }) => {
    return state.vaultLock.acquireCloudLock(args.vaultId);
  });

  ipcMain.handle('vault_lock_release', async (_e, args?: { vaultId?: string }) => {
    await state.vaultLock.releaseCloudLock(args?.vaultId);
  });

  ipcMain.handle('vault_lock_check', async (_e, args: { vaultId: string }) => {
    return state.vaultLock.checkLock(args.vaultId);
  });

  // ── Network share advisory locking ──────────────────────────────

  ipcMain.handle('vault_network_lock_check', async (_e, args: { vaultPath: string }) => {
    const authState = state.authService.getAuthState();
    const userId = authState.user?.id;
    return state.networkLock.checkLock(args.vaultPath, userId);
  });

  ipcMain.handle('vault_network_lock_acquire', async (_e, args: { vaultPath: string }) => {
    const authState = state.authService.getAuthState();
    if (!authState.user) throw new Error('Not authenticated');
    return state.networkLock.acquireLock(args.vaultPath, authState.user.id);
  });

  ipcMain.handle('vault_network_lock_release', async (_e, args?: { vaultPath?: string }) => {
    state.networkLock.releaseLock(args?.vaultPath);
  });

  ipcMain.handle('vault_is_network_path', async (_e, args: { filePath: string }) => {
    const { NetworkLockService } = await import('../services/vault/network-lock.js');
    return NetworkLockService.isNetworkPath(args.filePath);
  });
}
