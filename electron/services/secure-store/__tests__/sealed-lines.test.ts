// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalKey, openLine, openLocalKey, sealLine } from '../sealed-lines.js';
import { fakeSecureStore } from './fake-secure-store.js';

const AAD = Buffer.from('test-store-v1');
const WARNING = '[test] the key could not be opened';
const key = crypto.randomBytes(32);

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-sealed-'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('sealed lines', () => {
  it('opens what it sealed, text in any script', () => {
    const line = sealLine(key, AAD, 'héllo, 世界');
    expect(openLine(key, AAD, line)).toBe('héllo, 世界');
  });

  it('opens nothing with another key, another AAD, or a damaged line', () => {
    const line = sealLine(key, AAD, 'secret words');
    expect(openLine(crypto.randomBytes(32), AAD, line)).toBeNull();
    expect(openLine(key, Buffer.from('other-store-v1'), line)).toBeNull();
    expect(openLine(key, AAD, line.slice(0, 20))).toBeNull();
    expect(openLine(key, AAD, '')).toBeNull();
  });
});

describe('the local key', () => {
  const keyFile = () => path.join(dir, 'sub', 'store.key');

  it('is made once, sealed by the OS store, and opened again', async () => {
    const store = fakeSecureStore();
    const made = await createLocalKey(store, keyFile());
    expect(made).toHaveLength(32);
    expect(fs.readFileSync(keyFile(), 'latin1')).toMatch(/^k1:/);
    expect(fs.statSync(path.dirname(keyFile())).mode & 0o777).toBe(0o700);
    expect(await openLocalKey(store, keyFile(), WARNING)).toEqual(made);
  });

  it('is not a key when the sealed text is not one', async () => {
    const store = fakeSecureStore();
    fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
    const keyText = Buffer.alloc(32).toString('base64');
    for (const text of ['not json', JSON.stringify({ v: 2, key: keyText }), JSON.stringify({ v: 1, key: 5 }), JSON.stringify({ v: 1, key: 'c2hvcnQ=' }), 'null']) {
      fs.writeFileSync(keyFile(), await store.encryptStringAsync(text));
      expect(await openLocalKey(store, keyFile(), WARNING)).toBeNull();
    }
    fs.writeFileSync(keyFile(), await store.encryptStringAsync(JSON.stringify({ v: 1, key: keyText })));
    expect(await openLocalKey(store, keyFile(), WARNING)).toEqual(Buffer.alloc(32));
  });

  it('says why, and keeps the key file, when the OS store cannot open it', async () => {
    const store = fakeSecureStore();
    await createLocalKey(store, keyFile());
    const before = fs.readFileSync(keyFile());
    store.decryptFails = true;
    expect(await openLocalKey(store, keyFile(), WARNING)).toBeNull();
    expect(console.warn).toHaveBeenCalledWith(WARNING, { name: 'Error' });
    expect(fs.readFileSync(keyFile())).toEqual(before);
  });

  it('rejects, and keeps the key file, when the OS store gave no key at this start', async () => {
    const store = fakeSecureStore();
    await createLocalKey(store, keyFile());
    const before = fs.readFileSync(keyFile());
    store.noKeyThisStart = true;
    await expect(openLocalKey(store, keyFile(), WARNING)).rejects.toThrow('temporarily unavailable');
    expect(fs.readFileSync(keyFile())).toEqual(before);
  });
});
