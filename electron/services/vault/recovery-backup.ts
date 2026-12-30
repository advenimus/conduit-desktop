/**
 * The identity key's recovery backup (`user_key_backups`): made with a new recovery passphrase,
 * opened with what the user types, and made again for a user whose backup predates recovery codes.
 * The server holds only the encrypted key; the passphrase is shown once and never stored.
 */

import { decryptPrivateKeyFromRecovery, encryptPrivateKeyForRecovery, generateRecoveryPassphrase } from './team-crypto.js';
import { RECOVERY_KDF_CODE, recoveryBackupOutdated, recoveryPassphraseCandidates } from './recovery-code.js';

export interface RecoveryBackupRow {
  encrypted_private_key_b64: string;
  kdf_salt_b64: string;
  kdf_algorithm?: string | null;
}

export interface RecoveryBackupPorts {
  readBackup(): Promise<RecoveryBackupRow | null>;
  writeBackup(row: Required<RecoveryBackupRow>): Promise<void>;
  /** This device's identity private key, or null when it has none. */
  loadPrivateKey(): Promise<Buffer | null>;
}

export interface RecoveryStatus {
  hasBackup: boolean;
  /** The backup was made with a passphrase from before recovery codes. */
  outdated: boolean;
  /** This device holds the identity key, so it can make a new backup. */
  canRenew: boolean;
}

/** A new passphrase and the backup row it opens. */
export async function newRecoveryBackup(privateDer: Buffer): Promise<{ passphrase: string; row: Required<RecoveryBackupRow> }> {
  const passphrase = generateRecoveryPassphrase();
  const { encryptedB64, saltB64 } = await encryptPrivateKeyForRecovery(privateDer, passphrase);
  return { passphrase, row: { encrypted_private_key_b64: encryptedB64, kdf_salt_b64: saltB64, kdf_algorithm: RECOVERY_KDF_CODE } };
}

/** The identity private key from the backup and what the user typed; throws when it does not open. */
export async function openRecoveryBackup(backup: RecoveryBackupRow, typed: string): Promise<Buffer> {
  for (const passphrase of recoveryPassphraseCandidates(typed)) {
    try {
      return await decryptPrivateKeyFromRecovery(backup.encrypted_private_key_b64, backup.kdf_salt_b64, passphrase);
    } catch {
      // Not this form of the passphrase: try the next one.
    }
  }
  throw new Error('Invalid recovery passphrase');
}

export async function recoveryStatus(ports: RecoveryBackupPorts): Promise<RecoveryStatus> {
  const backup = await ports.readBackup();
  if (backup === null) return { hasBackup: false, outdated: false, canRenew: false };
  const key = await ports.loadPrivateKey();
  key?.fill(0);
  return { hasBackup: true, outdated: recoveryBackupOutdated(backup.kdf_algorithm), canRenew: key !== null };
}

/** Replaces the backup with one under a new passphrase, which the user must write down; the old passphrase stops working. */
export async function renewRecoveryBackup(ports: RecoveryBackupPorts): Promise<string> {
  const privateDer = await ports.loadPrivateKey();
  if (privateDer === null) throw new Error('This device has no team key to back up. Set up team access on this device first.');
  try {
    const { passphrase, row } = await newRecoveryBackup(privateDer);
    await ports.writeBackup(row);
    return passphrase;
  } finally {
    privateDer.fill(0);
  }
}
