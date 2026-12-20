/**
 * The app side of backup restores and backup wiring: which vault a restore targets (always the
 * vault the backup came from, read from the backup's own content), the checks it runs first,
 * the whole-file replace of a vault that does not sync (it locks only that vault), and the
 * snapshot source backups use for vaults the sync engine manages (spec 5.10).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppState } from '../services/state.js';
import { sameRealpath } from '../services/sync/host-electron-settings.js';
import { readVaultFileIdentity, readVaultIdentity } from '../services/vault/backup-identity.js';
import { CLOUD_BACKUP_DAMAGED_MESSAGE } from '../services/vault/cloud-crypto.js';
import { chooseRestoreTarget, type OpenVaultForRestore, type RestoreTarget } from '../services/vault/restore-target.js';
import { RESTORE_OPEN_VAULT_FIRST_MESSAGE, type ReplaceInput, type RestoreHost } from './backup-restore.js';
import { readSettings } from './settings.js';
export { backupSnapshot } from './backup-snapshot-source.js';
import { InvalidSyncRequest } from './sync-args.js';
import { UserFacingError } from './sync-errors.js';
import { lockPersonalVaultOf } from './vault-lock-flow.js';
import { finishPersonalUnlock } from './vault.js';

export const SIGN_IN_TO_RESTORE_MESSAGE = 'Sign in to restore a cloud backup.';
export const DOWNLOAD_FAILED_MESSAGE = 'Could not download the backup. Check your connection and try again.';
export const RESTORE_OTHER_VAULT_MESSAGE = 'This backup is of another vault. Open and unlock the vault it came from, then restore it again.';
export const RESTORE_AMBIGUOUS_MESSAGE = 'This backup matches more than one open vault. Open the settings of the vault to restore into, then try again.';
export const RESTORE_UNREADABLE_MESSAGE = 'This backup could not be read as a vault.';

const PRIVATE_FILE_MODE = 0o600;
const MAX_VAULT_NAME_LENGTH = 255;
const MAX_STORAGE_PATH_LENGTH = 1024;
const SQLITE_SIDE_FILES = ['-wal', '-shm'] as const;
const VAULT_EXTENSION_RE = /\.conduit$/i;

/**
 * The new-vault form turns cloud backup on before anything is in the vault; its first upload
 * waits for content (the next edit), so the oldest cloud backup is never an empty vault.
 */
export function vaultHasContent(vault: { listEntries(): readonly unknown[]; listFolders(): readonly unknown[] }): boolean {
  return vault.listEntries().length > 0 || vault.listFolders().length > 0;
}

export function requireSignedInUser(state: AppState): { readonly id: string } {
  const auth = state.authService.getAuthState();
  if (!auth.isAuthenticated || !auth.user) throw new UserFacingError(SIGN_IN_TO_RESTORE_MESSAGE);
  return auth.user;
}

/** A backup object in the user's own folder, without `..` or empty segments. */
export function requireStoragePath(v: unknown, userId: string): string {
  if (typeof v !== 'string' || v.length > MAX_STORAGE_PATH_LENGTH || !v.startsWith(`${userId}/`)) {
    throw new InvalidSyncRequest('backup path');
  }
  if (v.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) throw new InvalidSyncRequest('backup path');
  return v;
}

/** A plain file name (no folders), used to find or name the restored vault. */
export function optionalVaultName(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const ok = typeof v === 'string' && v.length <= MAX_VAULT_NAME_LENGTH && !/[\\/\0]/.test(v) && v !== '.' && v !== '..';
  if (!ok) throw new InvalidSyncRequest('vault name');
  return v;
}

/** A recent vault with that name, else `{dataDir}/{name}.conduit`; no name: the default vault. */
export function cloudRestoreTarget(state: AppState, vaultName: string | null): string {
  if (vaultName === null) return state.getDefaultVaultPath();
  const match = readSettings().recent_vaults.find((p) => path.basename(p).replace(VAULT_EXTENSION_RE, '') === vaultName);
  return match ?? path.join(state.getDataDir(), `${vaultName}.conduit`);
}

/** Download errors other than a wrong password or a damaged blob become one plain message. */
export async function downloadForRestore(download: () => Promise<Buffer>): Promise<Buffer> {
  try {
    return await download();
  } catch (err) {
    const message = (err as Error)?.message ?? '';
    if (message.startsWith('Invalid master password') || message === CLOUD_BACKUP_DAMAGED_MESSAGE) throw err;
    console.error('[cloud-sync] backup download failed:', message);
    throw new UserFacingError(DOWNLOAD_FAILED_MESSAGE);
  }
}

/** Stale side files of the replaced vault would be replayed onto the restored file. */
function writeVaultFile(vaultPath: string, bytes: Buffer): void {
  fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
  for (const suffix of SQLITE_SIDE_FILES) fs.rmSync(`${vaultPath}${suffix}`, { force: true });
  const tmp = `${vaultPath}.tmp`;
  fs.writeFileSync(tmp, bytes, { mode: PRIVATE_FILE_MODE });
  fs.renameSync(tmp, vaultPath);
}

export interface ReplaceOptions {
  /** Cloud restores turn cloud backup back on (it was on when the backup was made). */
  readonly enableCloudBackup?: boolean;
}

type HeldVault = ReturnType<AppState['appSync']['heldVaults']>[number];

/** The open personal vault whose file is `vaultPath`, if any. */
function heldAt(state: AppState, vaultPath: string): HeldVault | null {
  return state.appSync.heldVaults().find((h) => sameRealpath(h.path, vaultPath, process.platform)) ?? null;
}

function openForRestore(state: AppState, named: string | null): OpenVaultForRestore[] {
  return state.appSync.heldVaults().map((h) => {
    const unlocked = h.vault.isUnlocked();
    const vault = h.vault as unknown as { peekVaultId(): string | null };
    return { lineageId: h.lineageId, vaultId: unlocked ? vault.peekVaultId() : null, path: path.resolve(h.path), named: h.lineageId === named, softLocked: !unlocked };
  });
}

const REFUSAL_MESSAGES: Record<Extract<RestoreTarget, { kind: 'refused' }>['reason'], string> = {
  'not-open': RESTORE_OPEN_VAULT_FIRST_MESSAGE,
  'other-vault': RESTORE_OTHER_VAULT_MESSAGE,
  ambiguous: RESTORE_AMBIGUOUS_MESSAGE,
};

/**
 * The file a restore of these backup bytes writes into: the open vault the backup came from (of
 * several open copies, the one `named`), else `fallbackPath` when it holds no other vault.
 * Refusals are user-facing errors.
 */
export async function restoreTargetFor(state: AppState, bytes: Buffer, fallbackPath: string, named: string | null, tmpRoot = os.tmpdir()): Promise<string> {
  const backup = await readVaultIdentity(bytes, tmpRoot);
  if (backup === null) throw new UserFacingError(RESTORE_UNREADABLE_MESSAGE);
  const fallback = { path: path.resolve(fallbackPath), identity: await readVaultFileIdentity(fallbackPath, tmpRoot) };
  const target = chooseRestoreTarget({ backup, open: openForRestore(state, named), fallback });
  if (target.kind === 'refused') {
    console.warn('[backup] restore refused', { reason: target.reason });
    throw new UserFacingError(REFUSAL_MESSAGES[target.reason]);
  }
  return target.path;
}

/** Locks only the vault being replaced (if open); every other open vault stays open. */
async function replaceAndOpen(state: AppState, input: ReplaceInput, opts: ReplaceOptions): Promise<void> {
  const held = heldAt(state, input.vaultPath);
  if (held !== null) await lockPersonalVaultOf(state, held.lineageId);
  writeVaultFile(input.vaultPath, input.bytes);
  const opened = await state.appSync.openPersonalVault({ path: input.vaultPath, password: input.password, source: input.source });
  if (opts.enableCloudBackup) state.personalVaultOf(opened.lineageId)?.setCloudSyncEnabled(true);
  await finishPersonalUnlock(input.password, opened.lineageId);
}

export function appRestoreHost(state: AppState, opts: ReplaceOptions = {}): RestoreHost {
  return {
    engineVaultFor: (vaultPath) => {
      const held = heldAt(state, vaultPath);
      return held !== null && state.appSync.isEngineManaged(held.lineageId) ? state.appSync.engineVault(held.lineageId) : null;
    },
    syncsWhenOpened: (vaultPath) => state.appSync.syncsWhenOpened(vaultPath),
    replaceAndOpen: (input) => replaceAndOpen(state, input, opts),
  };
}
