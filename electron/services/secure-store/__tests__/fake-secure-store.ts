import type { SecureStore } from '../secure-store.js';

const DECRYPT_ERROR = 'Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.';
const BUSY_ERROR = 'safeStorage.decryptStringAsync is temporarily unavailable. Please try again.';

/**
 * An in-memory stand-in for Electron's async safeStorage. Sealed bytes look like `k<generation>:<base64>`;
 * `rotate()` moves to a new key, after which older bytes still open but ask to be sealed again,
 * the way the OS store reports a rotated key.
 */
export function fakeSecureStore() {
  const s = {
    available: true,
    generation: 1,
    encryptFails: false,
    decryptFails: false,
    /** The OS gave no key at this start: nothing opens or seals until the app restarts, though it still says it is available. */
    noKeyThisStart: false,
    /** Linux: the keyring gave no key at this start, so Chromium seals with its public key and opens only what that key sealed. */
    publicKeyThisStart: false,
    backend: 'gnome_libsecret',
    seals: 0,
    opens: 0,
    rotate() {
      s.generation += 1;
    },
    async isAsyncEncryptionAvailable() {
      return s.available;
    },
    async encryptStringAsync(plain: string) {
      if (s.encryptFails || s.noKeyThisStart) throw new Error('Error while encrypting the text provided to safeStorage.encryptStringAsync.');
      s.seals += 1;
      if (s.publicKeyThisStart) return Buffer.from(`v10${Buffer.from(plain).toString('base64')}`);
      return Buffer.from(`k${s.generation}:${Buffer.from(plain).toString('base64')}`);
    },
    async decryptStringAsync(sealed: Buffer) {
      s.opens += 1;
      if (s.noKeyThisStart) throw new Error(BUSY_ERROR);
      if (s.decryptFails) throw new Error(DECRYPT_ERROR);
      if (sealed.toString('latin1', 0, 3) === 'v10') return { result: Buffer.from(sealed.toString('latin1', 3), 'base64').toString(), shouldReEncrypt: !s.publicKeyThisStart };
      if (s.publicKeyThisStart) throw new Error(DECRYPT_ERROR);
      const m = /^k(\d+):(.*)$/s.exec(sealed.toString('latin1'));
      if (!m) throw new Error(DECRYPT_ERROR);
      return { result: Buffer.from(m[2], 'base64').toString(), shouldReEncrypt: Number(m[1]) < s.generation };
    },
    getSelectedStorageBackend: () => s.backend,
  };
  return s satisfies SecureStore & Record<string, unknown>;
}

/** The key store does not answer the next seals until the returned function is called. */
export function keyStoreHangs(store: FakeSecureStore): () => void {
  const seal = store.encryptStringAsync;
  let answer = (): void => {};
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  store.encryptStringAsync = async (plain) => {
    await answered;
    return seal(plain);
  };
  return () => answer();
}

export type FakeSecureStore = ReturnType<typeof fakeSecureStore>;
