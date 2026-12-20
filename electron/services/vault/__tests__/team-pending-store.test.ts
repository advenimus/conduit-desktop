// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { PendingChanges } from '../team-pending-store.js';

describe('PendingChanges', () => {
  it('keeps each kind and id once until removed, and survives a reopen', () => {
    const db = new Database(':memory:');
    const pending = new PendingChanges(db);
    pending.add('entry', 'a');
    pending.add('entry', 'a');
    pending.add('folder', 'a');
    pending.add('password_history', 'h');
    expect(pending.list()).toEqual([
      { type: 'entry', id: 'a' },
      { type: 'folder', id: 'a' },
      { type: 'password_history', id: 'h' },
    ]);

    pending.remove('entry', 'a');
    expect(new PendingChanges(db).list()).toEqual([{ type: 'folder', id: 'a' }, { type: 'password_history', id: 'h' }]);
  });

  it('ignores rows of a kind it does not know', () => {
    const db = new Database(':memory:');
    const pending = new PendingChanges(db);
    db.prepare("INSERT INTO vault_sync_pending VALUES ('meta', 'x')").run();
    expect(pending.list()).toEqual([]);
  });
});
