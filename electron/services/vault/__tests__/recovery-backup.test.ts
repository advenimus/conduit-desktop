// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { encryptPrivateKeyForRecovery, generateIdentityKeyPair } from '../team-crypto.js';
import { canonicalRecoveryCode, RECOVERY_KDF_CODE, recoveryBackupOutdated } from '../recovery-code.js';
import { newRecoveryBackup, openRecoveryBackup, recoveryStatus, renewRecoveryBackup, type RecoveryBackupPorts, type RecoveryBackupRow } from '../recovery-backup.js';

const WORDS = 'crest - dawn - edge - fern - gate - spark';

function world(backup: RecoveryBackupRow | null, key: Buffer | null) {
  const w = { backup, writes: 0 };
  const ports: RecoveryBackupPorts = {
    readBackup: async () => w.backup,
    writeBackup: async (row) => {
      w.writes++;
      w.backup = row;
    },
    loadPrivateKey: async () => (key === null ? null : Buffer.from(key)),
  };
  return { w, ports };
}

describe('a recovery code typed back', () => {
  it('forgives case, spaces, dashes and look-alike letters, and refuses what is no code', () => {
    expect(canonicalRecoveryCode('ABCD EFGH JKMN PQRS TVWX YZ01 2345')).toBe('abcd-efgh-jkmn-pqrs-tvwx-yz01-2345');
    expect(canonicalRecoveryCode('abcd-efgh-jkmn-pqrs-tvwx-yzoi-2345')).toBe('abcd-efgh-jkmn-pqrs-tvwx-yz01-2345');
    expect(canonicalRecoveryCode('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-234')).toBeNull();
    expect(canonicalRecoveryCode('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-234U')).toBeNull();
  });

  it('is made and shown in lowercase, so a phone keyboard that does not capitalize types it exactly as shown', async () => {
    const { privateDer } = generateIdentityKeyPair();
    const { passphrase } = await newRecoveryBackup(privateDer);
    expect(passphrase).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){6}$/);
    expect(canonicalRecoveryCode(passphrase)).toBe(passphrase);
  });

  it('opens a new backup however the code is typed', async () => {
    const { privateDer } = generateIdentityKeyPair();
    const { passphrase, row } = await newRecoveryBackup(privateDer);
    expect(row.kdf_algorithm).toBe(RECOVERY_KDF_CODE);
    expect(await openRecoveryBackup(row, ` ${passphrase.toUpperCase().replaceAll('-', ' ')} `)).toEqual(privateDer);
    await expect(openRecoveryBackup(row, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345')).rejects.toThrow('Invalid recovery passphrase');
  });

  it('still opens a backup made with a 6-word passphrase, typed as it was shown', async () => {
    const { privateDer } = generateIdentityKeyPair();
    const { encryptedB64, saltB64 } = await encryptPrivateKeyForRecovery(privateDer, WORDS);
    expect(await openRecoveryBackup({ encrypted_private_key_b64: encryptedB64, kdf_salt_b64: saltB64 }, `${WORDS}\n`)).toEqual(privateDer);
  });
});

describe('a backup from before recovery codes', () => {
  const { privateDer } = generateIdentityKeyPair();
  let old: RecoveryBackupRow;
  beforeAll(async () => {
    const { encryptedB64, saltB64 } = await encryptPrivateKeyForRecovery(privateDer, WORDS);
    old = { encrypted_private_key_b64: encryptedB64, kdf_salt_b64: saltB64, kdf_algorithm: 'pbkdf2-sha256-600k' };
  });

  it('is outdated; a code backup and no backup are not', async () => {
    expect(recoveryBackupOutdated('pbkdf2-sha256-600k')).toBe(true);
    expect(recoveryBackupOutdated(null)).toBe(true);
    expect(recoveryBackupOutdated(RECOVERY_KDF_CODE)).toBe(false);
    expect(await recoveryStatus(world(old, privateDer).ports)).toEqual({ hasBackup: true, outdated: true, canRenew: true });
    expect(await recoveryStatus(world(old, null).ports)).toEqual({ hasBackup: true, outdated: true, canRenew: false });
    expect(await recoveryStatus(world(null, privateDer).ports)).toEqual({ hasBackup: false, outdated: false, canRenew: false });
  });

  it('is made again only on request, under a new code that opens it; the old passphrase then stops working', async () => {
    const { w, ports } = world(old, privateDer);
    await recoveryStatus(ports);
    expect(w.writes).toBe(0);

    const code = await renewRecoveryBackup(ports);

    expect(w.writes).toBe(1);
    expect(await recoveryStatus(ports)).toEqual({ hasBackup: true, outdated: false, canRenew: true });
    expect(await openRecoveryBackup(w.backup!, code)).toEqual(privateDer);
    await expect(openRecoveryBackup(w.backup!, WORDS)).rejects.toThrow('Invalid recovery passphrase');
  });

  it('is never replaced by a device without the team key', async () => {
    const { w, ports } = world(old, null);
    await expect(renewRecoveryBackup(ports)).rejects.toThrow('no team key');
    expect(w.backup).toBe(old);
  });
});
