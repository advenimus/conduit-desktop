// @vitest-environment node
/** The login list crosses to the windows: it may carry an entry's drawing and color, and nothing else new. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConduitVault } from '../vault.js';

const LISTED_KEYS = ['color', 'created_at', 'credential_type', 'domain', 'icon', 'id', 'name', 'tags', 'username'];

let dir: string;
let vault: ConduitVault;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-list-credentials-'));
  vault = new ConduitVault(path.join(dir, 'v.conduit'));
  vault.initialize('test_master_password');
});

afterEach(() => {
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

function listedWith(appearance: { icon?: string | null; color?: string | null }) {
  const made = vault.createEntry({ name: 'Login', entry_type: 'credential', password: 'hunter2', private_key: 'KEY', totp_secret: 'JBSWY3DP', notes: 'private words', ...appearance });
  const listed = vault.listCredentials().find((c) => c.id === made.id);
  if (!listed) throw new Error('the login is not listed');
  return listed;
}

describe('listCredentials, an entry\'s own drawing and color', () => {
  it('carries both as they were saved', () => {
    expect(listedWith({ icon: 'IconDatabase', color: '#ec4899' })).toMatchObject({ icon: 'IconDatabase', color: '#ec4899' });
  });

  it('adds nothing else: no secret, note or config crosses', () => {
    const listed = listedWith({ icon: 'IconDatabase', color: '#ec4899' });
    expect(Object.keys(listed).sort()).toEqual(LISTED_KEYS);
    expect(JSON.stringify(listed)).not.toMatch(/hunter2|KEY|JBSWY3DP|private words/);
  });

  it.each(['#06b6d4', '#ABCDEF', '#abc', '#abcd', '#11223344'])('keeps the hex color %s', (color) => {
    expect(listedWith({ color }).color).toBe(color);
  });

  it.each([
    'red',
    'rgb(1,2,3)',
    '#12',
    '#12345',
    '#1234567',
    '#ggg',
    ' #ffffff',
    '#ffffff\n',
    '#fff;background:url(https://x.example/a)',
    'url(https://x.example/a)',
    'var(--c-accent)',
    'expression(alert(1))',
    '"><img src=x onerror=alert(1)>',
    '',
  ])('gives no color for %j', (color) => {
    expect(listedWith({ color }).color).toBeNull();
  });

  it.each([
    '"><img src=x onerror=alert(1)>',
    '<svg onload=alert(1)>',
    '__proto__',
    'IconKey extra',
    'iconKey',
    'Icon',
    'IconKey\n',
    `Icon${'a'.repeat(200)}`,
    'server.fill',
    '',
  ])('gives no drawing name for %j', (icon) => {
    expect(listedWith({ icon }).icon).toBeNull();
  });

  it('gives a name this version has no drawing for, which the window answers with the type\'s own', () => {
    expect(listedWith({ icon: 'IconFromALaterVersion' }).icon).toBe('IconFromALaterVersion');
  });

  it('gives neither for an entry saved without them', () => {
    expect(listedWith({})).toMatchObject({ icon: null, color: null });
  });

  it('gives neither when the stored values are not words', () => {
    const made = vault.createEntry({ name: 'Old', entry_type: 'credential', icon: 7 as unknown as string, color: 16711680 as unknown as string });
    expect(vault.listCredentials().find((c) => c.id === made.id)).toMatchObject({ icon: null, color: null });
  });
});
