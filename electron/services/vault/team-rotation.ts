import type { ConduitDb } from '../backend/conduit-db.js';
import { cipherOfKey, resealedMemoryConfig } from '../memory/memory-seal.js';
import { decrypt, encrypt } from './crypto.js';
import { unwrapVEK } from './team-crypto.js';
import type { ConduitVault } from './vault.js';

const ENTRY_COLUMNS = ['password_encrypted', 'private_key_encrypted', 'config_encrypted', 'tags_encrypted', 'totp_secret_encrypted'];
type Row = Record<string, unknown>;
type Fields = Record<string, string | null>;

/** Re-encrypt the server snapshot rather than uploading this device's potentially older cache.
 * Config may contain memory text and revisions that are themselves sealed with the vault key. */
function replacement(id: string, field: string, value: string, from: Buffer, to: Buffer): string {
  const bytes = decrypt(Buffer.from(value, 'base64'), from);
  try {
    if (field === 'config_encrypted') {
      const config = JSON.parse(bytes.toString('utf8'));
      const moved = resealedMemoryConfig({ id, config }, cipherOfKey(from), cipherOfKey(to));
      if (moved) return encrypt(Buffer.from(JSON.stringify(moved)), to).toString('base64');
    }
    return encrypt(bytes, to).toString('base64');
  } finally {
    bytes.fill(0);
  }
}

function rewrite(rows: Row[], columns: string[], from: Buffer, to: Buffer) {
  return rows.map((row) => {
    const id = row.id;
    if (typeof id !== 'string') throw new Error('Missing vault row ID.');
    const before: Fields = {};
    const after: Fields = {};
    for (const column of columns) {
      const value = row[column];
      if (value !== null && typeof value !== 'string') throw new Error('Incomplete encrypted vault row.');
      before[column] = value;
      after[column] = value === null ? null : replacement(id, column, value, from, to);
    }
    return { id, before, after };
  });
}

export async function rotationRows(db: ConduitDb, id: string, vault: ConduitVault, nextKey: Buffer, memberCount: number, assertCurrent: () => void) {
  const [entries, history] = await Promise.all([
    db.from<Row[]>('vault_entries').select(['id', ...ENTRY_COLUMNS].join(',')).eq('vault_id', id),
    db.from<Row[]>('vault_password_history').select('id,password_encrypted').eq('vault_id', id),
  ]);
  assertCurrent();
  if (entries.error || history.error || !entries.data || !history.data) throw new Error('Could not read all vault data for rotation.');
  // Two guards, the version row, one wrap per member, and only the rows with ciphertext.
  // Match the API's transaction ceiling before preparing or sending a large request.
  const touched = (rows: Row[], columns: string[]) => rows.filter((row) => columns.some((c) => row[c] != null)).length;
  if (3 + memberCount + touched(entries.data, ENTRY_COLUMNS) + touched(history.data, ['password_encrypted']) > 100) {
    throw new Error('The vault is too large to rotate safely in one transaction. No keys were changed.');
  }
  // Borrow the key only for this synchronous step. A lock clears it.
  const key = vault.getEncryptionKey();
  return {
    p_entries: rewrite(entries.data, ENTRY_COLUMNS, key, nextKey),
    p_history: rewrite(history.data, ['password_encrypted'], key, nextKey),
  };
}

interface Opening {
  db: ConduitDb;
  id: string;
  version: number;
  userId: string;
  privateDer: Buffer;
  publicDer: Buffer;
  assertCurrent(): void;
}

/** Other devices and a caller that lost the commit reply may still have a prior cache.
 * Verify current access first, then migrate in place, preserving pending edits and history. */
export async function openTeamCache(vault: ConduitVault, currentKey: Buffer, opening: Opening): Promise<void> {
  opening.assertCurrent();
  try {
    vault.unlockWithKey(currentKey);
    return;
  } catch (err) {
    if (opening.version <= 1 || !(err instanceof Error) || err.message !== 'Invalid vault encryption key') throw err;
  }
  const { db, id, userId, privateDer, publicDer, version } = opening;
  const previous = await db.from('vault_key_wraps').select('*').eq('team_vault_id', id).eq('user_id', userId)
    .lt('key_version', version).order('key_version', { ascending: false });
  opening.assertCurrent();
  if (previous.error || !previous.data) throw new Error('Unable to read the keys for your older vault cache. Reopen to try again.');
  for (const row of previous.data) {
    let key: Buffer;
    try {
      key = unwrapVEK({ ephemeralPublicKeyB64: row.ephemeral_public_key_b64, encryptedVekB64: row.encrypted_vek_b64 }, privateDer, publicDer);
    } catch {
      // A previous identity may own this historical wrap.
      continue;
    }
    try {
      vault.unlockWithKey(key);
    } catch (err) {
      if (err instanceof Error && err.message === 'Invalid vault encryption key') continue;
      throw err;
    } finally {
      key.fill(0);
    }
    try {
      vault.rekey(currentKey);
      return;
    } catch (err) {
      vault.lock();
      throw err;
    }
  }
  throw new Error('The older vault cache could not be unlocked. Its local changes have been preserved.');
}
