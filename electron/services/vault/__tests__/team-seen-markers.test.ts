// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { SeenMarkers } from '../team-seen-markers.js';

describe('SeenMarkers', () => {
  it('keeps one marker per kind and id, replaced by the next one and removed on drop', () => {
    const db = new Database(':memory:');
    const seen = new SeenMarkers(db);
    expect(seen.get('entry', 'a')).toBeNull();

    seen.set('entry', 'a', '2030-01-01T00:00:01.000Z');
    seen.set('folder', 'a', '2030-01-01T00:00:09.000Z');
    seen.set('entry', 'a', '2030-01-01T00:00:02.000Z');
    expect(seen.get('entry', 'a')).toBe('2030-01-01T00:00:02.000Z');
    expect(seen.get('folder', 'a')).toBe('2030-01-01T00:00:09.000Z');

    seen.drop('entry', 'a');
    expect(seen.get('entry', 'a')).toBeNull();
    expect(seen.get('folder', 'a')).toBe('2030-01-01T00:00:09.000Z');
  });

  it('ignores a marker that is not text', () => {
    const seen = new SeenMarkers(new Database(':memory:'));
    seen.set('entry', 'a', '2030-01-01T00:00:01.000Z');
    seen.set('entry', 'a', null);
    seen.set('entry', 'a', '');
    seen.set('entry', 'a', 12);
    expect(seen.get('entry', 'a')).toBe('2030-01-01T00:00:01.000Z');
  });

  it('works on a file that already has the table from the old migration, keeping its rows', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE vault_sync_meta (entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      cloud_version INTEGER NOT NULL DEFAULT 0, last_synced_at TEXT, PRIMARY KEY (entity_type, entity_id))`);
    db.prepare("INSERT INTO vault_sync_meta VALUES ('entry', 'old', 3, 'x')").run();
    const seen = new SeenMarkers(db);
    expect(seen.get('entry', 'old')).toBe('x');
    seen.set('entry', 'old', 'y');
    expect(db.prepare("SELECT cloud_version AS v FROM vault_sync_meta WHERE entity_id = 'old'").get()).toEqual({ v: 3 });
  });
});
