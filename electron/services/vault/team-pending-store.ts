import type Database from 'better-sqlite3';
import type { VaultMutation } from './vault.js';

export type PendingKind = VaultMutation['type'];

const KINDS: ReadonlySet<string> = new Set<PendingKind>(['entry', 'folder', 'password_history']);

/**
 * Team rows with a local change not yet on the server, kept in the vault file so they survive a
 * quit. Only the kind and id: the upload reads the row's content from the vault when it sends.
 */
export class PendingChanges {
  private readonly addStmt: Database.Statement;
  private readonly removeStmt: Database.Statement;
  private readonly listStmt: Database.Statement;

  constructor(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS vault_sync_pending (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY (entity_type, entity_id)
      )
    `);
    this.addStmt = db.prepare('INSERT OR IGNORE INTO vault_sync_pending (entity_type, entity_id) VALUES (?, ?)');
    this.removeStmt = db.prepare('DELETE FROM vault_sync_pending WHERE entity_type = ? AND entity_id = ?');
    this.listStmt = db.prepare('SELECT entity_type AS type, entity_id AS id FROM vault_sync_pending');
  }

  add(type: PendingKind, id: string): void {
    this.addStmt.run(type, id);
  }

  remove(type: PendingKind, id: string): void {
    this.removeStmt.run(type, id);
  }

  list(): { type: PendingKind; id: string }[] {
    return (this.listStmt.all() as { type: string; id: string }[])
      .filter((r) => KINDS.has(r.type))
      .map((r) => ({ type: r.type as PendingKind, id: r.id }));
  }
}
