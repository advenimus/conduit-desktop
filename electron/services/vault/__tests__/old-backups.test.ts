// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptFromCloud } from '../cloud-crypto.js';
import { decryptAndPreview } from '../export-import.js';
import { decryptFromLocalBackup } from '../local-backup-crypto.js';
import { openRecoveryBackup } from '../recovery-backup.js';

/** Files written by Conduit 1.0.0, before keys were made off the main thread. */
const old = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./old-backups.json', import.meta.url)), 'utf8')) as {
  password: string;
  plain: string;
  local: string;
  cloud: string;
  cloudDeflated: string;
  cloudDeflatedPlainSha256: string;
  export: string;
  recovery: { encryptedB64: string; saltB64: string };
};
const bytes = (b64: string) => Buffer.from(b64, 'base64');

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-old-backups-'));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('backups made by 1.0.0 still open', () => {
  it('a local backup', async () => {
    expect((await decryptFromLocalBackup(bytes(old.local), old.password)).equals(bytes(old.plain))).toBe(true);
  });

  it('a cloud backup, plain and compressed', async () => {
    expect((await decryptFromCloud(bytes(old.cloud), old.password)).equals(bytes(old.plain))).toBe(true);
    const large = await decryptFromCloud(bytes(old.cloudDeflated), old.password);
    expect(crypto.createHash('sha256').update(large).digest('hex')).toBe(old.cloudDeflatedPlainSha256);
  });

  it('an export file', async () => {
    const file = path.join(dir, 'old.conduit-export');
    fs.writeFileSync(file, bytes(old.export));
    expect(await decryptAndPreview(file, old.password)).toMatchObject({ source_vault_name: 'Old', entry_count: 1, entry_type_counts: { ssh: 1 } });
  });

  it('a recovery backup', async () => {
    const row = { encrypted_private_key_b64: old.recovery.encryptedB64, kdf_salt_b64: old.recovery.saltB64 };
    expect((await openRecoveryBackup(row, old.password)).equals(bytes(old.plain))).toBe(true);
  });
});
