import { describe, expect, it, vi } from 'vitest';
import { keyStoreNoteOnce, readKeyStore, sealedWithPublicKey } from '../key-store.js';
import { fakeSecureStore } from './fake-secure-store.js';

describe('reading the key store of this computer', () => {
  it('names the macOS and Windows stores without asking for a Linux backend', async () => {
    const store = fakeSecureStore();
    const spy = vi.spyOn(store, 'getSelectedStorageBackend');
    expect(await readKeyStore(store, 'darwin')).toEqual({ usable: true, reason: 'ok', backend: 'keychain' });
    expect(await readKeyStore(store, 'win32')).toEqual({ usable: true, reason: 'ok', backend: 'dpapi' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('on Linux with no keyring (basic_text) it does not protect secrets', async () => {
    const store = fakeSecureStore();
    store.backend = 'basic_text';
    expect(await readKeyStore(store, 'linux')).toEqual({ usable: false, reason: 'weak', backend: 'basic_text' });
    store.backend = 'kwallet6';
    expect(await readKeyStore(store, 'linux')).toEqual({ usable: true, reason: 'ok', backend: 'kwallet6' });
  });

  it('a store that cannot encrypt, or that fails to answer, is unavailable', async () => {
    const store = fakeSecureStore();
    store.available = false;
    expect(await readKeyStore(store, 'linux')).toMatchObject({ usable: false, reason: 'unavailable' });
    const failing = { ...fakeSecureStore(), isAsyncEncryptionAvailable: async () => { throw new Error('no store'); } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await readKeyStore(failing, 'darwin')).toMatchObject({ usable: false, reason: 'unavailable' });
  });

  it('a store that says it is available but seals nothing gave no key at this start', async () => {
    const store = fakeSecureStore();
    store.noKeyThisStart = true;
    expect(await readKeyStore(store, 'darwin')).toEqual({ usable: false, reason: 'no-key', backend: 'keychain' });
    expect(await readKeyStore(store, 'win32')).toEqual({ usable: false, reason: 'no-key', backend: 'dpapi' });
  });

  it('on Linux a keyring that gave no key is caught by the public key Chromium seals with instead', async () => {
    const store = fakeSecureStore();
    store.publicKeyThisStart = true;
    expect(await readKeyStore(store, 'linux')).toEqual({ usable: false, reason: 'no-key', backend: 'gnome_libsecret' });
    store.backend = 'basic_text';
    expect(await readKeyStore(store, 'linux')).toMatchObject({ usable: false, reason: 'weak' });
  });

  it('the same tag on macOS and Windows is a key of their own', () => {
    const sealed = Buffer.from('v10sealed');
    expect(sealedWithPublicKey(sealed, 'linux')).toBe(true);
    expect(sealedWithPublicKey(Buffer.from('v11sealed'), 'linux')).toBe(false);
    expect(sealedWithPublicKey(sealed, 'darwin')).toBe(false);
    expect(sealedWithPublicKey(sealed, 'win32')).toBe(false);
  });

  it('a Linux store with no backend name, or one that throws, counts as unknown', async () => {
    const { getSelectedStorageBackend: _drop, ...nameless } = fakeSecureStore();
    expect(await readKeyStore(nameless, 'linux')).toEqual({ usable: false, reason: 'weak', backend: 'unknown' });
    const throwing = { ...fakeSecureStore(), getSelectedStorageBackend: () => { throw new Error('no backend'); } };
    expect(await readKeyStore(throwing, 'linux')).toEqual({ usable: false, reason: 'weak', backend: 'unknown' });
  });
});

describe('the note that says why nothing secret is saved', () => {
  it('is given once per start on Linux with no keyring, and never where a keyring protects secrets', async () => {
    const store = fakeSecureStore();
    store.backend = 'basic_text';
    const note = keyStoreNoteOnce(store, 'linux');
    expect(await note.take()).toMatchObject({ title: 'No system keyring found' });
    expect(await note.take()).toBeNull();
    expect(await keyStoreNoteOnce(store, 'linux').take()).not.toBeNull();

    store.backend = 'kwallet5';
    const quiet = keyStoreNoteOnce(store, 'linux');
    expect(await quiet.take()).toBeNull();
    store.backend = 'basic_text';
    expect(await quiet.take()).toMatchObject({ title: 'No system keyring found' });
    expect(await quiet.take()).toBeNull();
  });
});
