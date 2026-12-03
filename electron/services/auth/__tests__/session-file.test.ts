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
    await writeSessionFile(store, file, SAVED);
    expect(fs.readFileSync(file, 'latin1')).not.toContain('Fake-Session-Secret-7');
    expect(await readSessionFile(store, file)).toBe(SAVED);
  });

  it('is not written when it stopped being wanted while it was being sealed (a sign-out in between)', async () => {
    let wanted = true;
    const sealing = writeSessionFile(store, file, SAVED, () => wanted);
    wanted = false;
    await sealing;
    expect(fs.existsSync(file)).toBe(false);
  });

  it('is missing until one is saved', async () => {
    expect(await readSessionFile(store, file)).toBeNull();
  });

  it('reads a session sealed by an earlier version of the app and leaves the file as it was', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await store.encryptStringAsync(SAVED));
    const before = fs.readFileSync(file);
    expect(await readSessionFile(store, file)).toBe(SAVED);
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it('is sealed again when the OS store moves to a new key', async () => {
    await writeSessionFile(store, file, SAVED);
    store.rotate();
    expect(await readSessionFile(store, file)).toBe(SAVED);
    expect(fs.readFileSync(file, 'latin1').startsWith('k2:')).toBe(true);
    expect(await readSessionFile(store, file)).toBe(SAVED);
  });

  it('is kept as before, unsealed, where the OS store cannot encrypt', async () => {
    store.available = false;
    await writeSessionFile(store, file, SAVED);
    expect(fs.readFileSync(file, 'utf8')).toBe(SAVED);
    expect(await readSessionFile(store, file)).toBe(SAVED);
  });

  it('fails to read a file the OS store cannot open', async () => {
    await writeSessionFile(store, file, SAVED);
    store.decryptFails = true;
    await expect(readSessionFile(store, file)).rejects.toThrow(/decrypting/);
  });
});
