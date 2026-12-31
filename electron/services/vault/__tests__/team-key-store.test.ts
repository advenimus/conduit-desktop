// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { createTeamKeyStore } from '../team-key-store.js';
import { generateIdentityKeyPair } from '../team-crypto.js';

vi.mock('electron', () => ({ safeStorage: {} }));

let store: FakeSecureStore;
let dir: string;
let platform: NodeJS.Platform;
const keyFile = (userId: string) => path.join(dir, `conduit-identity-key-${userId}.enc`);
const make = () => createTeamKeyStore({ source: () => ({ store, platform }), dataDir: () => dir });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-key-'));
  store = fakeSecureStore();
  platform = 'linux';
  store.backend = 'basic_text';
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the team key on Linux with no system keyring', () => {
  it('is held for this run only: nothing is written, and a new start has no key', async () => {
    const { privateDer } = generateIdentityKeyPair();
    const keys = make();
    await keys.store(privateDer, 'user-1');
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(store.seals).toBe(0);
    expect(await keys.has('user-1')).toBe(true);
    expect(await keys.load('user-1')).toEqual(privateDer);

    const nextStart = make();
    expect(await nextStart.has('user-1')).toBe(false);
    expect(await nextStart.load('user-1')).toBeNull();
  });

  it('callers zeroing the key they stored or loaded leave the held key whole', async () => {
    const { privateDer } = generateIdentityKeyPair();
    const keys = make();
    const given = Buffer.from(privateDer);
    await keys.store(given, 'user-1');
    given.fill(0);
    (await keys.load('user-1'))!.fill(0);
    expect(await keys.load('user-1')).toEqual(privateDer);
  });

  it('an unsealed copy from an earlier version is held for this run and removed at start', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), privateDer.toString('base64'), 'utf-8');
    const keys = make();
    await keys.sweep();
    expect(fs.existsSync(keyFile('user-1'))).toBe(false);
    expect(await keys.has('user-1')).toBe(true);
    expect(await keys.load('user-1')).toEqual(privateDer);
  });

  it('a copy sealed under the plain-text fallback is held for this run and removed at start', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), await store.encryptStringAsync(privateDer.toString('base64')));
    const keys = make();
    await keys.sweep();
    expect(fs.existsSync(keyFile('user-1'))).toBe(false);
    expect(await keys.load('user-1')).toEqual(privateDer);
  });

  it('a copy sealed by a keyring that is away this start is kept, unused', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), await store.encryptStringAsync(privateDer.toString('base64')));
    store.decryptFails = true;
    const keys = make();
    await keys.sweep();
    expect(fs.existsSync(keyFile('user-1'))).toBe(true);
    expect(await keys.has('user-1')).toBe(false);
    expect(await keys.load('user-1')).toBeNull();
  });

  it('with no store at all, a sealed copy is kept unopened and an unsealed one is held and removed', async () => {
    store.available = false;
    const a = generateIdentityKeyPair().privateDer;
    const b = generateIdentityKeyPair().privateDer;
    fs.writeFileSync(keyFile('user-a'), Buffer.from(`k1:${a.toString('base64')}`));
    fs.writeFileSync(keyFile('user-b'), b.toString('base64'), 'utf-8');
    const keys = make();
    await keys.sweep();
    expect(store.opens).toBe(0);
    expect(fs.existsSync(keyFile('user-a'))).toBe(true);
    expect(fs.existsSync(keyFile('user-b'))).toBe(false);
    expect(await keys.has('user-a')).toBe(false);
    expect(await keys.load('user-a')).toBeNull();
    expect(await keys.load('user-b')).toEqual(b);
  });

  it('with a keyring that gave no key at this start, nothing is written, what it sealed waits, and a copy anyone can open is held and removed', async () => {
    store.backend = 'gnome_libsecret';
    const a = generateIdentityKeyPair().privateDer;
    const b = generateIdentityKeyPair().privateDer;
    fs.writeFileSync(keyFile('user-a'), await store.encryptStringAsync(a.toString('base64')));
    store.publicKeyThisStart = true;
    fs.writeFileSync(keyFile('user-b'), await store.encryptStringAsync(b.toString('base64')));
    const keys = make();
    await keys.sweep();
    expect(await keys.load('user-a')).toBeNull();
    expect(await keys.load('user-b')).toEqual(b);
    await keys.store(a, 'user-c');
    expect(fs.readdirSync(dir)).toEqual([path.basename(keyFile('user-a'))]);
    store.publicKeyThisStart = false;
    expect(await make().load('user-a')).toEqual(a);
  });

  it('a copy sealed with the public key is sealed again by the next start whose keyring gives a key', async () => {
    store.backend = 'gnome_libsecret';
    const a = generateIdentityKeyPair().privateDer;
    store.publicKeyThisStart = true;
    fs.writeFileSync(keyFile('user-a'), await store.encryptStringAsync(a.toString('base64')));
    store.publicKeyThisStart = false;
    await make().sweep();
    expect(fs.readFileSync(keyFile('user-a'), 'latin1').startsWith('k1:')).toBe(true);
    expect(await make().load('user-a')).toEqual(a);
  });

  it('a saved key waits only while the store cannot open it and none is held', async () => {
    store.backend = 'gnome_libsecret';
    const a = generateIdentityKeyPair().privateDer;
    await make().store(a, 'user-a');
    expect(await make().waiting('user-a')).toBe(false);
    store.publicKeyThisStart = true;
    const keys = make();
    expect(await keys.waiting('user-a')).toBe(true);
    expect(await keys.waiting('user-b')).toBe(false);
    await keys.store(a, 'user-a');
    expect(await keys.waiting('user-a')).toBe(false);
  });

  it('an unsealed copy ending in a new line is still found and removed', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), `${privateDer.toString('base64')}\n`, 'utf-8');
    expect(await make().load('user-1')).toEqual(privateDer);
    expect(fs.existsSync(keyFile('user-1'))).toBe(false);
  });

  it('a copy sealed by a keyring that is away reads as no key when loaded directly, and is kept', async () => {
    fs.writeFileSync(keyFile('user-1'), await store.encryptStringAsync(generateIdentityKeyPair().privateDer.toString('base64')));
    store.decryptFails = true;
    expect(await make().load('user-1')).toBeNull();
    expect(fs.existsSync(keyFile('user-1'))).toBe(true);
  });

  it('two loads at once of a weakly sealed copy both get the key', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), await store.encryptStringAsync(privateDer.toString('base64')));
    const keys = make();
    expect(await Promise.all([keys.load('user-1'), keys.load('user-1')])).toEqual([privateDer, privateDer]);
    expect(fs.existsSync(keyFile('user-1'))).toBe(false);
  });

  it('a start with no data folder yet has nothing to check', async () => {
    dir = path.join(dir, 'not-made-yet');
    await expect(make().sweep()).resolves.toBeUndefined();
  });

  it('leaves other files in the data folder alone', async () => {
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    fs.writeFileSync(path.join(dir, 'conduit-auth-session.enc'), 'x');
    await make().sweep();
    expect(fs.readdirSync(dir).sort()).toEqual(['conduit-auth-session.enc', 'settings.json']);
  });
});

describe('the team key where the key store protects it', () => {
  beforeEach(() => {
    store.backend = 'gnome_libsecret';
  });

  it('is sealed on disk and loads back on a new start', async () => {
    const { privateDer } = generateIdentityKeyPair();
    await make().store(privateDer, 'user-1');
    expect(fs.readFileSync(keyFile('user-1'), 'latin1')).not.toContain(privateDer.toString('base64'));
    const nextStart = make();
    expect(await nextStart.has('user-1')).toBe(true);
    expect(await nextStart.load('user-1')).toEqual(privateDer);
  });

  it('an unsealed copy from an earlier version is sealed in place at start', async () => {
    const { privateDer } = generateIdentityKeyPair();
    fs.writeFileSync(keyFile('user-1'), privateDer.toString('base64'), 'utf-8');
    await make().sweep();
    expect(fs.readFileSync(keyFile('user-1'), 'latin1').startsWith('k1:')).toBe(true);
    expect(await make().load('user-1')).toEqual(privateDer);
  });

  it('a key stored once a keyring is there replaces one held in memory before', async () => {
    store.backend = 'basic_text';
    const keys = make();
    await keys.store(generateIdentityKeyPair().privateDer, 'user-1');
    store.backend = 'gnome_libsecret';
    const { privateDer } = generateIdentityKeyPair();
    await keys.store(privateDer, 'user-1');
    expect(await keys.load('user-1')).toEqual(privateDer);
  });

  it('the sweep passes over the folders in the data folder', async () => {
    fs.mkdirSync(path.join(dir, 'auto-unlock'));
    fs.mkdirSync(path.join(dir, 'chats'));
    await expect(make().sweep()).resolves.toBeUndefined();
  });

  it('the sweep does not open sealed copies, so no key store prompt shows at start', async () => {
    await make().store(generateIdentityKeyPair().privateDer, 'user-1');
    await make().sweep();
    expect(store.opens).toBe(0);
  });

  it('a key held in memory before a keyring was there is still used', async () => {
    store.backend = 'basic_text';
    const { privateDer } = generateIdentityKeyPair();
    const keys = make();
    await keys.store(privateDer, 'user-1');
    store.backend = 'gnome_libsecret';
    expect(await keys.has('user-1')).toBe(true);
    expect(await keys.load('user-1')).toEqual(privateDer);
  });

  it('on macOS it follows whether the OS store can encrypt', async () => {
    platform = 'darwin';
    store.backend = 'basic_text';
    const { privateDer } = generateIdentityKeyPair();
    await make().store(privateDer, 'user-1');
    expect(fs.existsSync(keyFile('user-1'))).toBe(true);
    store.available = false;
    expect(await make().has('user-1')).toBe(false);
  });
});
