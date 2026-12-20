/**
 * Which vault a backup (or a vault file) is of, read from its own content: vault_meta.vault_id,
 * and the lineage (sync_state.lineage_id, or the one its salt gives for a vault that never
 * synced). Bytes are read from a private staged copy that is always removed.
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { lineageIdFromSalt } from '../sync/hashing.js';
import type { VaultIdentity } from './restore-target.js';

const STAGE_DIR_PREFIX = 'conduit-identity-';
const STAGE_FILE_NAME = 'vault.conduit';
const PRIVATE_FILE_MODE = 0o600;

function textValue(db: Database.Database, table: string, key: string): string | null {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (exists === undefined) return null;
  const row = db.prepare(`SELECT value FROM ${table} WHERE key = ?`).get(key) as { value: unknown } | undefined;
  return typeof row?.value === 'string' && row.value.length > 0 ? row.value : null;
}

function identityOf(file: string): VaultIdentity | null {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const vaultId = textValue(db, 'vault_meta', 'vault_id');
    const salt = textValue(db, 'vault_meta', 'salt');
    const lineageId = textValue(db, 'sync_state', 'lineage_id') ?? (salt === null ? null : lineageIdFromSalt(salt));
    return vaultId === null && lineageId === null ? null : { vaultId, lineageId };
  } finally {
    db.close();
  }
}

/** null when the bytes are not a readable Conduit vault. */
export async function readVaultIdentity(bytes: Buffer, tmpRoot: string): Promise<VaultIdentity | null> {
  const dir = await fs.promises.mkdtemp(path.join(tmpRoot, STAGE_DIR_PREFIX));
  try {
    const file = path.join(dir, STAGE_FILE_NAME);
    await fs.promises.writeFile(file, bytes, { mode: PRIVATE_FILE_MODE });
    return identityOf(file);
  } catch (err) {
    console.warn('[backup] could not read which vault a backup is of', { name: err instanceof Error ? err.name : 'Error' });
    return null;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/** The vault file at `filePath`: missing, unreadable, or its identity. */
export async function readVaultFileIdentity(filePath: string, tmpRoot: string): Promise<VaultIdentity | 'missing' | 'unreadable'> {
  let bytes: Buffer;
  try {
    bytes = await fs.promises.readFile(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return 'missing';
    return 'unreadable';
  }
  return (await readVaultIdentity(bytes, tmpRoot)) ?? 'unreadable';
}
