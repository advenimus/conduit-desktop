// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readKeyStore } from '../key-store.js';
import { sealedStoreKey, type SealedStoreKeyOptions } from '../sealed-store.js';
import { fakeSecureStore, type FakeSecureStore } from './fake-secure-store.js';

let dir: string;
let secureStore: FakeSecureStore;
const keyFile = () => path.join(dir, 'store.key');
const dataFile = () => path.join(dir, 'store.data');

const open = (more: Partial<SealedStoreKeyOptions> = {}) =>
  sealedStoreKey({
    secureStore,
    storeUsable: async () => (await readKeyStore(secureStore, 'linux')).usable,
    keyFile,
    hasSaved: () => fs.existsSync(dataFile()),
    warnings: { keyNotOpened: 'key not opened', notOpened: 'not opened', keyNotMade: 'key not made' },
    ...more,
  });

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-sealed-store-')), 'store');
  secureStore = fakeSecureStore();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('a sealed store key', () => {
  it('is saved with a new key on first write when nothing is saved', async () => {
    const store = open();
    expect(await store.status()).toBe('saved');
    expect(store.current()).toBeNull();
    const key = await store.forWrite();
    expect(fs.existsSync(keyFile())).toBe(true);
    const again = open();
    expect(await again.status()).toBe('saved');
    expect(again.current()).toEqual(key);
  });

  it('is unreadable when saved data has no key, and never makes a key to write over it', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dataFile(), 'saved');
    const store = open();
    expect(await store.status()).toBe('unreadable');
    await expect(store.forWrite()).rejects.toThrow();
    expect(fs.existsSync(keyFile())).toBe(false);
  });

  it('is unreadable when the key no longer opens, leaving the key file as it is', async () => {
    const first = open();
    await first.status();
    await first.forWrite();
    const keyBefore = fs.readFileSync(keyFile());
    secureStore.decryptFails = true;
    expect(await open().status()).toBe('unreadable');
    expect(fs.readFileSync(keyFile())).toEqual(keyBefore);
  });

  it.each(['noKeyThisStart', 'publicKeyThisStart'] as const)('is not_saved, never offering to delete, when the OS store gave no key at this start (%s); the next start opens it', async (why) => {
    const first = open();
    await first.status();
    const key = await first.forWrite();
    fs.writeFileSync(dataFile(), 'saved');
    const keyBefore = fs.readFileSync(keyFile());
    secureStore[why] = true;
    const store = open();
    expect(await store.status()).toBe('not_saved');
    const removed = vi.fn();
    expect(await store.startOver(removed)).toBe(false);
    expect(removed).not.toHaveBeenCalled();
    expect(fs.readFileSync(keyFile())).toEqual(keyBefore);
    secureStore[why] = false;
    const next = open();
    expect(await next.status()).toBe('saved');
    expect(next.current()).toEqual(key);
  });

  it('is unreadable when the store says its saved data does not open under the key', async () => {
    const first = open();
    await first.status();
    await first.forWrite();
    fs.writeFileSync(dataFile(), 'damaged');
    expect(await open({ opens: () => false }).status()).toBe('unreadable');
  });

  it('is not_saved, touching nothing, when the OS secure store cannot be used', async () => {
    const store = open({ storeUsable: async () => false });
    expect(await store.status()).toBe('not_saved');
    await expect(store.forWrite()).rejects.toThrow();
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('starts over only while unreadable, removing the saved data and the key', async () => {
    const removed = vi.fn();
    expect(await open().startOver(removed)).toBe(false);
    expect(removed).not.toHaveBeenCalled();

    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dataFile(), 'saved');
    fs.writeFileSync(keyFile(), 'not a key');
    secureStore.decryptFails = true;
    const store = open();
    expect(await store.startOver(() => fs.rmSync(dataFile()))).toBe(true);
    expect(fs.existsSync(dataFile())).toBe(false);
    expect(fs.existsSync(keyFile())).toBe(false);
    expect(await store.status()).toBe('saved');
  });

  it('is not_saved, with no key, when a new key cannot be made', async () => {
    secureStore.encryptFails = true;
    const store = open({ storeUsable: async () => true });
    expect(await store.status()).toBe('saved');
    expect(await store.forWrite()).toBeNull();
    expect(await store.status()).toBe('not_saved');
    expect(store.current()).toBeNull();
    expect(console.warn).toHaveBeenCalledWith('key not made', { name: 'Error' });
  });
});
