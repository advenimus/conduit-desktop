/** Reads and writes one personal vault's local backup setting in the settings file (rules in local-backup-settings.ts). */

import { folderHasBackupsOf } from '../services/vault/local-backup.js';
import type { PersonalTarget } from './personal-target.js';
import { readSettings, writeSettings } from './settings.js';
import { vaultBackupOf, withVaultBackup, type VaultLocalBackup } from './local-backup-settings.js';

function vaultIdOf(target: PersonalTarget): string | null {
  try {
    return target.vault.getVaultId();
  } catch {
    return null;
  }
}

/** The vault's own setting; a vault that was backing up under the old computer-wide setting adopts it here, once. */
export function vaultBackupSetting(target: PersonalTarget): VaultLocalBackup {
  const settings = readSettings();
  const fileVaultId = vaultIdOf(target);
  const { backup, adopted } = vaultBackupOf(settings, target.lineageId, {
    file: target.path,
    hasBackupsIn: (folder) => fileVaultId !== null && folderHasBackupsOf(folder, fileVaultId),
  });
  if (adopted !== null) {
    writeSettings(withVaultBackup(settings, target.lineageId, adopted));
    console.info('[local-backup] a vault kept the backup folder it used before backups were set per vault');
  }
  return backup;
}

/** Changes one vault's setting; every other vault's stays as it was. */
export function saveVaultBackup(lineageId: string, change: Partial<VaultLocalBackup>): VaultLocalBackup {
  const next = withVaultBackup(readSettings(), lineageId, change);
  writeSettings(next);
  return next.local_backups[lineageId];
}
