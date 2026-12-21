// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openSecret, sealSecret, secureStoreAvailable, secureStoreBusy } from '../secure-store.js';
import { fakeSecureStore, type FakeSecureStore } from './fake-secure-store.js';

let store: FakeSecureStore;

beforeEach(() => {
  store = fakeSecureStore();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('secure store', () => {
  it('opens what it sealed and leaves it in place while the key is current', async () => {
    const sealed = await sealSecret(store, 'hello');
    const reseal = vi.fn();
    expect(await openSecret(store, sealed, reseal)).toBe('hello');
    expect(reseal).not.toHaveBeenCalled();
  });

  it('seals the text again under the new key when the store asks for it', async () => {
    const sealed = await sealSecret(store, 'hello');
    store.rotate();
    const reseal = vi.fn();
    expect(await openSecret(store, sealed, reseal)).toBe('hello');
    expect(reseal).toHaveBeenCalledTimes(1);
    const fresh = reseal.mock.calls[0][0] as Buffer;
    expect(await store.decryptStringAsync(fresh)).toEqual({ result: 'hello', shouldReEncrypt: false });
  });

  it('still returns the text when sealing it again fails, and says so', async () => {
    const sealed = await sealSecret(store, 'hello');
    store.rotate();
    const reseal = vi.fn(async () => {
      throw new TypeError('disk full');
    });
    expect(await openSecret(store, sealed, reseal)).toBe('hello');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('old copy is kept'), { name: 'TypeError' });
  });

  it('rejects bytes it cannot open', async () => {
    await expect(openSecret(store, Buffer.from('not sealed'), vi.fn())).rejects.toThrow(/decrypting/);
  });

  it('is unavailable when the store says so or cannot answer', async () => {
    expect(await secureStoreAvailable(store)).toBe(true);
    store.available = false;
    expect(await secureStoreAvailable(store)).toBe(false);
    store.isAsyncEncryptionAvailable = async () => {
      throw new RangeError('no keyring');
    };
    expect(await secureStoreAvailable(store)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[secure-store] the secure store could not say whether it is available', { name: 'RangeError' });
  });

  it('names a failure that is not an Error plainly in the log', async () => {
    store.isAsyncEncryptionAvailable = async () => {
      throw 'keyring gone';
    };
    expect(await secureStoreAvailable(store)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), { name: 'Error' });
  });

  it('tells a store that is not ready yet from bytes it can never open', async () => {
    const sealed = await sealSecret(store, 'hello');
    store.noKeyThisStart = true;
    expect(secureStoreBusy(await openSecret(store, sealed, vi.fn()).catch((e: unknown) => e))).toBe(true);
    store.noKeyThisStart = false;
    expect(secureStoreBusy(await openSecret(store, Buffer.from('not sealed'), vi.fn()).catch((e: unknown) => e))).toBe(false);
    expect(secureStoreBusy('temporarily unavailable')).toBe(false);
  });
});
