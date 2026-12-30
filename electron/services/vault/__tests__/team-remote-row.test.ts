import { describe, expect, it } from 'vitest';
import {
  markerOf,
  marksSeen,
  remoteRowAction,
  type RemoteRowFacts,
  sameEntryContent,
  sameFolderContent,
  type TeamEntryContent,
  type TeamFolderContent,
} from '../team-remote-row.js';

const base: RemoteRowFacts = {
  pendingLocalChange: false,
  existsLocally: true,
  cloudDeleted: false,
  sameAsLocal: false,
  cloudMarker: '2030-01-01T00:00:02.000Z',
  seenMarker: '2030-01-01T00:00:01.000Z',
};

describe('remoteRowAction', () => {
  it('leaves a row alone while a local change to it waits to upload, deleted on the server or here', () => {
    expect(remoteRowAction({ ...base, pendingLocalChange: true })).toBe('skip');
    expect(remoteRowAction({ ...base, pendingLocalChange: true, existsLocally: false })).toBe('skip');
    expect(remoteRowAction({ ...base, pendingLocalChange: true, cloudDeleted: true })).toBe('skip');
  });

  it('deletes a row the server deleted, and does nothing when it is already gone here', () => {
    expect(remoteRowAction({ ...base, cloudDeleted: true })).toBe('delete');
    expect(remoteRowAction({ ...base, cloudDeleted: true, existsLocally: false })).toBe('skip');
  });

  it('inserts a row this device does not have', () => {
    expect(remoteRowAction({ ...base, existsLocally: false })).toBe('insert');
  });

  it('leaves a row equal to the local one alone', () => {
    expect(remoteRowAction({ ...base, sameAsLocal: true })).toBe('skip');
  });

  it('updates a row the server changed since this device last held it', () => {
    expect(remoteRowAction(base)).toBe('update');
  });

  it('leaves a row alone that the server has not changed since this device last held it', () => {
    expect(remoteRowAction({ ...base, seenMarker: base.cloudMarker })).toBe('skip');
  });

  it('updates a differing row when this device holds no record of it (Realtime, or never held)', () => {
    expect(remoteRowAction({ ...base, seenMarker: null })).toBe('update');
    expect(remoteRowAction({ ...base, seenMarker: null, cloudMarker: null })).toBe('update');
  });
});

describe('marksSeen', () => {
  it('records the server row once the local copy holds it', () => {
    expect(marksSeen(base, 'insert')).toBe(true);
    expect(marksSeen(base, 'update')).toBe(true);
    expect(marksSeen({ ...base, sameAsLocal: true }, 'skip')).toBe(true);
  });

  it('records nothing for a delete, a pending change, a missing row or a differing row', () => {
    expect(marksSeen({ ...base, cloudDeleted: true }, 'delete')).toBe(false);
    expect(marksSeen({ ...base, sameAsLocal: true, pendingLocalChange: true }, 'skip')).toBe(false);
    expect(marksSeen({ ...base, sameAsLocal: true, cloudDeleted: true }, 'skip')).toBe(false);
    expect(marksSeen({ ...base, sameAsLocal: true, existsLocally: false }, 'skip')).toBe(false);
    expect(marksSeen({ ...base, seenMarker: base.cloudMarker }, 'skip')).toBe(false);
  });
});

describe('markerOf', () => {
  it('reads updated_at as text and nothing else', () => {
    expect(markerOf({ updated_at: '2030-01-01T00:00:00.000Z' })).toBe('2030-01-01T00:00:00.000Z');
    expect(markerOf({ updated_at: '' })).toBeNull();
    expect(markerOf({ updated_at: 5 })).toBeNull();
    expect(markerOf({})).toBeNull();
  });
});

const entry: TeamEntryContent = {
  name: 'web01',
  entry_type: 'ssh',
  folder_id: 'f1',
  parent_entry_id: 'p1',
  sort_order: 3,
  host: '10.0.0.1',
  port: 22,
  username: 'root',
  domain: 'corp',
  icon: 'server',
  color: '#fff',
  notes: 'n',
  password: 'pw',
  private_key: 'pk',
  totp_secret: 'totp',
  config: { a: 1, nested: { b: [1, 2] } },
  tags: ['x', 'y'],
  is_favorite: true,
  credential_id: 'c1',
  credential_type: 'password',
};

describe('sameEntryContent', () => {
  it('holds for a copy with fresh objects', () => {
    expect(sameEntryContent(entry, { ...entry, config: { a: 1, nested: { b: [1, 2] } }, tags: ['x', 'y'] })).toBe(true);
  });

  const changes: [keyof TeamEntryContent, unknown][] = [
    ['name', 'web02'],
    ['entry_type', 'rdp'],
    ['folder_id', null],
    ['parent_entry_id', null],
    ['sort_order', 4],
    ['host', '10.0.0.2'],
    ['port', 2222],
    ['username', 'admin'],
    ['domain', null],
    ['icon', null],
    ['color', '#000'],
    ['notes', null],
    ['password', 'pw2'],
    ['private_key', null],
    ['totp_secret', null],
    ['config', { a: 2, nested: { b: [1, 2] } }],
    ['tags', ['x']],
    ['is_favorite', false],
    ['credential_id', null],
    ['credential_type', 'ssh_key'],
  ];
  it.each(changes)('fails when %s differs', (field, value) => {
    expect(sameEntryContent(entry, { ...entry, [field]: value })).toBe(false);
  });
});

const folder: TeamFolderContent = { name: 'Servers', parent_id: 'p', sort_order: 1, icon: 'folder', color: '#abc' };

describe('sameFolderContent', () => {
  it('holds for a copy', () => {
    expect(sameFolderContent(folder, { ...folder })).toBe(true);
  });

  const changes: [keyof TeamFolderContent, unknown][] = [
    ['name', 'Prod'],
    ['parent_id', null],
    ['sort_order', 2],
    ['icon', null],
    ['color', null],
  ];
  it.each(changes)('fails when %s differs', (field, value) => {
    expect(sameFolderContent(folder, { ...folder, [field]: value })).toBe(false);
  });
});
