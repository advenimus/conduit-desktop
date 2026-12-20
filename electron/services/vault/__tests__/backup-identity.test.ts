// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readVaultFileIdentity, readVaultIdentity } from '../backup-identity.js';
import { lineageIdFromSalt } from '../../sync/hashing.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-backup-identity-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function vaultFile(name: string, meta: Record<string, string>, lineage?: string): string {
  const file = path.join(root, name);
  const db = new Database(file);
  db.exec('CREATE TABLE vault_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  for (const [k, v] of Object.entries(meta)) db.prepare('INSERT INTO vault_meta (key, value) VALUES (?, ?)').run(k, v);
  if (lineage !== undefined) {
    db.exec('CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT)');
    db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?)').run('lineage_id', lineage);
  }
  db.close();
  return file;
}

describe('which vault a backup is of, read from its own bytes', () => {
  it('a synced vault: its vault id and lineage', async () => {
    const bytes = fs.readFileSync(vaultFile('synced.conduit', { vault_id: 'vault-a', salt: 'c2FsdA==' }, 'lineage-a'));
    expect(await readVaultIdentity(bytes, root)).toEqual({ vaultId: 'vault-a', lineageId: 'lineage-a' });
  });

  it('a backup with the WAL header (a working copy snapshot) reads the same', async () => {
    const file = vaultFile('wal.conduit', { vault_id: 'vault-a' }, 'lineage-a');
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.close();
    expect(await readVaultIdentity(fs.readFileSync(file), root)).toEqual({ vaultId: 'vault-a', lineageId: 'lineage-a' });
  });

  it('a vault that never synced: the lineage its salt gives', async () => {
    const bytes = fs.readFileSync(vaultFile('private.conduit', { salt: 'c2FsdA==' }));
    expect(await readVaultIdentity(bytes, root)).toEqual({ vaultId: null, lineageId: lineageIdFromSalt('c2FsdA==') });
  });

  it('bytes that are not a vault have no identity, and nothing is left in the work folder', async () => {
    expect(await readVaultIdentity(Buffer.from('not a database'), root)).toBeNull();
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('a file on disk: missing, unreadable, or its identity', async () => {
    expect(await readVaultFileIdentity(path.join(root, 'none.conduit'), root)).toBe('missing');
    fs.writeFileSync(path.join(root, 'junk.conduit'), 'junk');
    expect(await readVaultFileIdentity(path.join(root, 'junk.conduit'), root)).toBe('unreadable');
    const file = vaultFile('a.conduit', { vault_id: 'vault-a' });
    expect(await readVaultFileIdentity(file, root)).toEqual({ vaultId: 'vault-a', lineageId: null });
  });
});
