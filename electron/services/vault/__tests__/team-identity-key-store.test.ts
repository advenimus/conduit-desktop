// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const env = vi.hoisted(() => ({ dir: '', store: null as unknown }));
vi.mock('electron', () => ({ safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }) }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => env.dir }));

const { generateIdentityKeyPair, hasPrivateKey, loadPrivateKey, storePrivateKey } = await import('../team-crypto.js');

let store: FakeSecureStore;
const keyFile = (userId: string) => path.join(env.dir, `conduit-identity-key-${userId}.enc`);

beforeEach(() => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-key-'));
  store = fakeSecureStore();
  env.store = store;
});

describe('the team identity key on this computer', () => {
  it('is sealed by the OS secure store and loads back', async () => {
    const { privateDer } = generateIdentityKeyPair();
    await storePrivateKey(privateDer, 'user-1');
    expect(hasPrivateKey('user-1')).toBe(true);
    expect(fs.readFileSync(keyFile('user-1'), 'latin1')).not.toContain(privateDer.toString('base64'));
    expect(await loadPrivateKey('user-1')).toEqual(privateDer);
    expect(await loadPrivateKey('user-2')).toBeNull();
  });

  it('loads a key sealed by an earlier version of the app and leaves the file as it was', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), await store.encryptStringAsync(privateDer.toString('base64')));
    const before = fs.readFileSync(keyFile('user-1'));
    expect(await loadPrivateKey('user-1')).toEqual(privateDer);
    expect(fs.readFileSync(keyFile('user-1'))).toEqual(before);
  });

  it('is sealed again when the OS store moves to a new key', async () => {
    const { privateDer } = generateIdentityKeyPair();
    await storePrivateKey(privateDer, 'user-1');
    store.rotate();
    expect(await loadPrivateKey('user-1')).toEqual(privateDer);
    expect(fs.readFileSync(keyFile('user-1'), 'latin1').startsWith('k2:')).toBe(true);
    expect(await loadPrivateKey('user-1')).toEqual(privateDer);
  });

  it('is kept as before, unsealed, where the OS store cannot encrypt', async () => {
    store.available = false;
    const { privateDer } = generateIdentityKeyPair();
    await storePrivateKey(privateDer, 'user-1');
    expect(fs.readFileSync(keyFile('user-1'), 'utf8')).toBe(privateDer.toString('base64'));
    expect(await loadPrivateKey('user-1')).toEqual(privateDer);
  });
});
