import { describe, expect, it } from 'vitest';
import {
  remoteRowAction,
  sameEntryContent,
  sameFolderContent,
  type TeamEntryContent,
  type TeamFolderContent,
} from '../team-remote-row.js';

describe('remoteRowAction', () => {
  it('leaves a row alone while a local change to it waits to upload, even one deleted here', () => {
    expect(remoteRowAction({ pendingLocalChange: true, existsLocally: true, sameAsLocal: false })).toBe('skip');
    expect(remoteRowAction({ pendingLocalChange: true, existsLocally: false, sameAsLocal: false })).toBe('skip');
  });

  it('inserts a row this device does not have', () => {
    expect(remoteRowAction({ pendingLocalChange: false, existsLocally: false, sameAsLocal: false })).toBe('insert');
  });

  it('leaves a row equal to the local one alone', () => {
    expect(remoteRowAction({ pendingLocalChange: false, existsLocally: true, sameAsLocal: true })).toBe('skip');
  });

  it('updates a row that differs from the local one', () => {
    expect(remoteRowAction({ pendingLocalChange: false, existsLocally: true, sameAsLocal: false })).toBe('update');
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
