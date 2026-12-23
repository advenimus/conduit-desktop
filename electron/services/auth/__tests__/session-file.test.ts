// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { readSessionFile, writeSessionFile } from '../session-file.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const SAVED = JSON.stringify({ session_secret: 'Fake-Session-Secret-7', expire: null, user: { id: 'user-1' } });

let store: FakeSecureStore;
let file: string;

beforeEach(() => {
  store = fakeSecureStore();
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'session-file-')), 'conduit', 'conduit-auth-session.enc');
});

describe('the saved sign-in session', () => {
  it('is sealed by the OS secure store and reads back', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    expect(fs.readFileSync(file, 'latin1')).not.toContain('Fake-Session-Secret-7');
    expect(await readSessionFile(store, 'darwin', file)).toBe(SAVED);
  });

  it('is not written when it stopped being wanted while it was being sealed (a sign-out in between)', async () => {
    let wanted = true;
    const sealing = writeSessionFile(store, 'darwin', file, SAVED, () => wanted);
    wanted = false;
    await sealing;
    expect(fs.existsSync(file)).toBe(false);
  });

  it('is missing until one is saved', async () => {
    expect(await readSessionFile(store, 'darwin', file)).toBeNull();
  });

  it('reads a session sealed by an earlier version of the app and leaves the file as it was', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await store.encryptStringAsync(SAVED));
    const before = fs.readFileSync(file);
    expect(await readSessionFile(store, 'darwin', file)).toBe(SAVED);
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it('is sealed again when the OS store moves to a new key', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.rotate();
    expect(await readSessionFile(store, 'darwin', file)).toBe(SAVED);
    expect(fs.readFileSync(file, 'latin1').startsWith('k2:')).toBe(true);
    expect(await readSessionFile(store, 'darwin', file)).toBe(SAVED);
  });

  it('is not written, and an earlier copy is removed, where the OS store cannot encrypt', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.available = false;
    await writeSessionFile(store, 'darwin', file, SAVED);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('an unsealed copy left by an earlier version is removed at the next start, and the user signs in again', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SAVED);
    expect(await readSessionFile(store, 'darwin', file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a sealed copy is removed while the OS store cannot open it, and the user signs in again', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.available = false;
    expect(await readSessionFile(store, 'darwin', file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a sealed copy is kept when the OS store gave no key at this start, and opens at the next one', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.noKeyThisStart = true;
    expect(await readSessionFile(store, 'darwin', file)).toBeNull();
    store.noKeyThisStart = false;
    expect(await readSessionFile(store, 'darwin', file)).toBe(SAVED);
  });

  it('a new sign-in at a start with no key removes the copy of the old one', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.noKeyThisStart = true;
    await writeSessionFile(store, 'darwin', file, SAVED);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('fails to read a file the OS store cannot open', async () => {
    await writeSessionFile(store, 'darwin', file, SAVED);
    store.decryptFails = true;
    await expect(readSessionFile(store, 'darwin', file)).rejects.toThrow(/decrypting/);
  });
});

describe('the saved sign-in session on Linux with no system keyring', () => {
  beforeEach(() => {
    store.backend = 'basic_text';
  });

  it('is never written, even though the store offers to encrypt', async () => {
    await writeSessionFile(store, 'linux', file, SAVED);
    expect(fs.existsSync(file)).toBe(false);
    expect(store.seals).toBe(0);
  });

  it('an unsealed copy from an earlier version is removed at the next start', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SAVED);
    expect(await readSessionFile(store, 'linux', file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('a copy sealed under the plain-text fallback is removed at the next start without being opened', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await store.encryptStringAsync(SAVED));
    expect(await readSessionFile(store, 'linux', file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    expect(store.opens).toBe(0);
  });

  it('is never sealed with the public key a keyring that gave no key leaves, and a copy that was is removed', async () => {
    store.backend = 'gnome_libsecret';
    store.publicKeyThisStart = true;
    await writeSessionFile(store, 'linux', file, SAVED);
    expect(fs.existsSync(file)).toBe(false);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await store.encryptStringAsync(SAVED));
    expect(await readSessionFile(store, 'linux', file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('with a system keyring it is sealed and reads back', async () => {
    store.backend = 'gnome_libsecret';
    await writeSessionFile(store, 'linux', file, SAVED);
    expect(fs.readFileSync(file, 'latin1')).not.toContain('Fake-Session-Secret-7');
    expect(await readSessionFile(store, 'linux', file)).toBe(SAVED);
  });
});
