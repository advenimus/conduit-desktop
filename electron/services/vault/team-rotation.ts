import crypto from 'node:crypto';
import type { ConduitDb } from '../backend/conduit-db.js';
import { cipherOfKey, resealedMemoryConfig } from '../memory/memory-seal.js';
import { decrypt, encrypt } from './crypto.js';
import { unwrapVEK } from './team-crypto.js';
import { EARLIER_KEYS_UNREAD, KEY_CHANGED } from './team-key-check.js';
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

const KEY_MOVES_META = 'next_key_pairs';
const KEY_MOVES_LABEL = 'conduit-next-vault-key-v1';

/** A rotation this account sent from this computer: the saved copy may move from one key to the other. */
interface KeyMove {
  account: string;
  from: string;
  to: string;
}

const fingerprintOf = (key: Buffer) => crypto.createHash('sha256').update(KEY_MOVES_LABEL).update(key).digest('hex');
const moveOf = (vault: ConduitVault, account: string, nextKey: Buffer): KeyMove =>
  ({ account, from: fingerprintOf(vault.getEncryptionKey()), to: fingerprintOf(nextKey) });
const sameMove = (a: KeyMove) => (b: KeyMove) => a.account === b.account && a.from === b.from && a.to === b.to;

function keyMoves(vault: ConduitVault): KeyMove[] {
  const sealed = vault.getDatabase().getMeta(KEY_MOVES_META);
  if (!sealed) return [];
  try {
    return JSON.parse(decrypt(Buffer.from(sealed, 'base64'), vault.getEncryptionKey()).toString('utf8')) as KeyMove[];
  } catch {
    // Left over from before the copy moved to its present key.
    return [];
  }
}

function saveKeyMoves(vault: ConduitVault, moves: KeyMove[]): void {
  const sealed = moves.length ? encrypt(Buffer.from(JSON.stringify(moves)), vault.getEncryptionKey()).toString('base64') : '';
  vault.getDatabase().setMeta(KEY_MOVES_META, sealed);
}

/** Remembers a rotation in the saved copy, sealed with its present key, beside earlier tries whose outcome is unknown. */
export function expectNextKey(vault: ConduitVault, account: string, nextKey: Buffer): void {
  saveKeyMoves(vault, [...keyMoves(vault), moveOf(vault, account, nextKey)]);
}

/** The server did not take this rotation. Earlier tries stay. */
export function forgetNextKey(vault: ConduitVault, account: string, nextKey: Buffer): void {
  const refused = sameMove(moveOf(vault, account, nextKey));
  saveKeyMoves(vault, keyMoves(vault).filter((move) => !refused(move)));
}

/** Moves the saved copy to its new key. No other try is accepted after that. */
export function moveToNextKey(vault: ConduitVault, nextKey: Buffer): void {
  vault.rekey(nextKey);
  saveKeyMoves(vault, []);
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

/** Opens the saved copy with the vault's key. A copy made with another key stays as it is, except
 * when this account sent that very change from this computer and lost the server's reply. */
export async function openTeamCache(vault: ConduitVault, currentKey: Buffer, opening: Opening): Promise<void> {
  opening.assertCurrent();
  if (opensWith(vault, currentKey)) return;
  const { db, id, userId, privateDer, publicDer, version } = opening;
  const previous = await db.from('vault_key_wraps').select('*').eq('team_vault_id', id).eq('user_id', userId)
    .lt('key_version', version).order('key_version', { ascending: false });
  opening.assertCurrent();
  if (previous.error || !previous.data) {
    console.warn('[team-vault] could not read the earlier keys', { code: previous.error?.code });
    throw new Error(EARLIER_KEYS_UNREAD);
  }
  for (const row of previous.data) {
    let key: Buffer;
    try {
      key = unwrapVEK({ ephemeralPublicKeyB64: row.ephemeral_public_key_b64, encryptedVekB64: row.encrypted_vek_b64 }, privateDer, publicDer);
    } catch {
      // A previous identity may own this historical wrap.
      continue;
    }
    try {
      if (!opensWith(vault, key)) continue;
    } finally {
      key.fill(0);
    }
    try {
      if (!keyMoves(vault).some(sameMove(moveOf(vault, userId, currentKey)))) throw new Error(KEY_CHANGED);
      moveToNextKey(vault, currentKey);
      return;
    } catch (err) {
      vault.lock();
      throw err;
    }
  }
  throw new Error(KEY_CHANGED);
}

function opensWith(vault: ConduitVault, key: Buffer): boolean {
  try {
    vault.unlockWithKey(key);
    return true;
  } catch (err) {
    if (err instanceof Error && err.message === 'Invalid vault encryption key') return false;
    throw err;
  }
}
