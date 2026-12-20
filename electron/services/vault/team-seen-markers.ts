import type Database from 'better-sqlite3';

export type SeenKind = 'entry' | 'folder';

/**
 * The server's updated_at of each team row as this device last held it, in vault_sync_meta
 * (last_synced_at). Comparing the server's value with the server's value keeps one clock in the
 * decision. Files created at the current schema never ran the migration that adds the table.
 */
export class SeenMarkers {
  private readonly getStmt: Database.Statement;
  private readonly setStmt: Database.Statement;
  private readonly dropStmt: Database.Statement;

  constructor(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS vault_sync_meta (
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        cloud_version INTEGER NOT NULL DEFAULT 0,
        last_synced_at TEXT,
        PRIMARY KEY (entity_type, entity_id)
      )
    `);
    this.getStmt = db.prepare('SELECT last_synced_at AS seen FROM vault_sync_meta WHERE entity_type = ? AND entity_id = ?');
    this.setStmt = db.prepare(`
      INSERT INTO vault_sync_meta (entity_type, entity_id, last_synced_at) VALUES (?, ?, ?)
      ON CONFLICT(entity_type, entity_id) DO UPDATE SET last_synced_at = excluded.last_synced_at
    `);
    this.dropStmt = db.prepare('DELETE FROM vault_sync_meta WHERE entity_type = ? AND entity_id = ?');
  }

  get(kind: SeenKind, id: string): string | null {
    const row = this.getStmt.get(kind, id) as { seen: string | null } | undefined;
    return row?.seen ?? null;
  }

  set(kind: SeenKind, id: string, cloudUpdatedAt: unknown): void {
    if (typeof cloudUpdatedAt !== 'string' || cloudUpdatedAt === '') return;
    this.setStmt.run(kind, id, cloudUpdatedAt);
  }

  drop(kind: SeenKind, id: string): void {
    this.dropStmt.run(kind, id);
  }
}
