/**
 * vault_rename and vault_change_password, of the open personal vault each names (vaultId).
 * A vault the sync engine manages renames only its shared file and changes its password in
 * one working-copy transaction with a new key epoch (spec 4.8); a vault opened in place keeps
 * today's lock, rename and re-unlock, and today's in-place password change.
 */

import { ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AppState } from '../services/state.js';
import { readSettings, writeSettings } from './settings.js';
import { resolveBiometricKeys, restoreBiometricAfterPasswordChange } from './biometric-lineage.js';
import { wireBackupServices } from './vault-wiring.js';
import { openPersonalAndFinish, requireMasterPassword } from './vault-unlock.js';
import { withStartupPathMoved } from './startup-vault-core.js';
import { withTrustPathMoved } from './vault-trust-rules.js';
import { endTrustBy } from './vault-trust.js';
import { resealAfterPasswordChange, savedUnlockAt } from './auto-unlock-lifecycle.js';
import { lifecycleDeps } from './startup-vault.js';
import { NOT_PERSONAL_MESSAGE, unlockedPersonalTarget, type PersonalTarget } from './personal-target.js';

const VAULT_EXTENSION = '.conduit';
const SIDE_FILE_SUFFIXES = ['-wal', '-shm'] as const;

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** Strip the .conduit suffix and path separators, and trim. */
export function sanitizeVaultName(newName: unknown): string {
  const raw = typeof newName === 'string' ? newName : '';
  const sanitized = raw.replace(/\.conduit$/i, '').replace(/[/\\]/g, '').trim();
  if (!sanitized) throw new Error('Invalid vault name');
  return sanitized;
}

function requirePersonalUnlocked(state: AppState, args: unknown, what: 'rename' | 'change password'): PersonalTarget {
  try {
    return unlockedPersonalTarget(state, args, what);
  } catch (err) {
    if (!(err instanceof Error) || err.message !== NOT_PERSONAL_MESSAGE) throw err;
    throw new Error(what === 'rename' ? 'Cannot rename a team vault from here' : 'Cannot change password on a team vault');
  }
}

function recordRenameInSettings(oldPath: string, newPath: string): void {
  const settings = readSettings();
  writeSettings(withStartupPathMoved({
    ...settings,
    last_vault_path: newPath,
    recent_vaults: settings.recent_vaults.map((p) => (p === oldPath ? newPath : p)),
    trusted_vaults: withTrustPathMoved(settings.trusted_vaults, oldPath, newPath),
  }, oldPath, newPath));
}

async function renameShared(state: AppState, target: PersonalTarget, fileName: string, masterPassword: string): Promise<string> {
  const newPath = await state.appSync.renameShared(target.lineageId, fileName);
  target.vault.rebindSharedPath(newPath);
  recordRenameInSettings(target.path, newPath);
  wireBackupServices(state, { ...target, path: newPath }, masterPassword);
  console.info('[vault] renamed the shared vault file');
  return newPath;
}

/** The vault closes (its sessions keep running), its files move, and it opens again from the new file. */
async function renameInPlace(state: AppState, target: PersonalTarget, newPath: string, masterPassword: string): Promise<string> {
  const oldPath = target.path;
  stopBackups(state, target);
  await state.appSync.lockVault(target.lineageId);
  fs.renameSync(oldPath, newPath);
  for (const suffix of SIDE_FILE_SUFFIXES) {
    const old = oldPath + suffix;
    if (fs.existsSync(old)) fs.renameSync(old, newPath + suffix);
  }
  recordRenameInSettings(oldPath, newPath);
  await openPersonalAndFinish(state, { path: newPath, password: masterPassword, source: 'vault_rename' });
  return newPath;
}

async function renameVault(state: AppState, args: unknown): Promise<string> {
  const target = requirePersonalUnlocked(state, args, 'rename');
  // Read before any teardown clears it.
  const masterPassword = state.backupSlotOf(target.vault).currentMasterPassword;
  if (!masterPassword) throw new Error('Master password not available');
  const sanitized = sanitizeVaultName(record(args).newName);
  const oldPath = target.path;
  const newPath = path.join(path.dirname(oldPath), `${sanitized}${VAULT_EXTENSION}`);
  if (newPath === oldPath) return oldPath;
  if (fs.existsSync(newPath)) {
    throw new Error(`A vault named "${sanitized}${VAULT_EXTENSION}" already exists in this directory`);
  }
  return state.appSync.isEngineManaged(target.lineageId)
    ? renameShared(state, target, `${sanitized}${VAULT_EXTENSION}`, masterPassword)
    : renameInPlace(state, target, newPath, masterPassword);
}

interface ChangePasswordArgs {
  readonly currentPassword: string;
  readonly newPassword: string;
  readonly eraseRecentlyDeleted: boolean;
}

function parseChangePassword(args: unknown): ChangePasswordArgs {
  return {
    currentPassword: requireMasterPassword(args, 'currentPassword'),
    newPassword: requireMasterPassword(args, 'newPassword'),
    eraseRecentlyDeleted: record(args).eraseRecentlyDeleted === true,
  };
}

function revertChatStore(state: AppState, a: ChangePasswordArgs): void {
  if (!state.chatStore.isUnlocked()) return;
  try {
    state.chatStore.changePassword(a.newPassword, a.currentPassword);
  } catch (err) {
    console.warn('[vault] chat store kept the new password after a failed vault password change', { name: errName(err) });
  }
}

async function changeVaultPassword(state: AppState, target: PersonalTarget, a: ChangePasswordArgs, engine: boolean): Promise<void> {
  if (engine) {
    await state.appSync.changePassword(target.lineageId, a.currentPassword, a.newPassword, a.eraseRecentlyDeleted);
    return;
  }
  target.vault.changePassword(a.currentPassword, a.newPassword);
  // Salt and key_source are written outside the rekey transaction; flush them into the file.
  target.vault.save();
}

/** Stops the vault's backups before re-encryption; its master password goes with them. */
function stopBackups(state: AppState, target: PersonalTarget): void {
  target.vault.setOnMutation(null);
  state.stopBackupsOf(target.vault);
}

async function changePassword(state: AppState, args: unknown): Promise<void> {
  const target = requirePersonalUnlocked(state, args, 'change password');
  const a = parseChangePassword(args);
  const engine = state.appSync.isEngineManaged(target.lineageId);
  const previousPassword = state.backupSlotOf(target.vault).currentMasterPassword;
  const biometricBefore = await resolveBiometricKeys(state, target.path);
  const autoUnlock = lifecycleDeps(state);
  const autoUnlockBefore = savedUnlockAt(autoUnlock, target.path);

  stopBackups(state, target);
  // Re-key the chat store BEFORE the vault when it follows this vault: if this fails, nothing has changed yet.
  const chatRekeyed = state.chatStoreVault === target.vault && state.chatStore.exists() && state.chatStore.isUnlocked();
  try {
    if (chatRekeyed) state.chatStore.changePassword(a.currentPassword, a.newPassword);
  } catch (err) {
    if (previousPassword) wireBackupServices(state, target, previousPassword);
    throw err;
  }
  try {
    await changeVaultPassword(state, target, a, engine);
  } catch (err) {
    if (chatRekeyed) revertChatStore(state, a);
    if (previousPassword) wireBackupServices(state, target, previousPassword);
    throw err;
  }
  await endTrustBy(state, { vaultId: target.lineageId, path: null, cause: 'password-change' });
  wireBackupServices(state, target, a.newPassword);
  await restoreBiometricAfterPasswordChange(state, target, biometricBefore, a.newPassword);
  await resealAfterPasswordChange(autoUnlock, target, autoUnlockBefore, a.newPassword);
  console.info('[vault] vault password changed', { engine });
}

export function registerVaultManageHandlers(state: AppState): void {
  ipcMain.handle('vault_rename', async (_e, args) => renameVault(state, args));
  ipcMain.handle('vault_change_password', async (_e, args) => changePassword(state, args));
}
