/**
 * The OS secure store (Electron's async safeStorage: Keychain on macOS, DPAPI on Windows, the
 * desktop keyring on Linux). Every local secret the app keeps goes through here. Bytes sealed by
 * the older sync calls open here unchanged: both use the same key and format.
 */

export interface SecureStore {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plain: string): Promise<Buffer>;
  decryptStringAsync(sealed: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

const LOG = '[secure-store]';

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

export function sealSecret(store: SecureStore, plain: string): Promise<Buffer> {
  return store.encryptStringAsync(plain);
}

/**
 * Opens sealed bytes. When the store has moved to a new key, the text is sealed again and handed to
 * `reseal` to replace the old bytes; if that fails the old bytes still open, so the text is returned.
 */
export async function openSecret(store: SecureStore, sealed: Buffer, reseal: (fresh: Buffer) => void | Promise<void>): Promise<string> {
  const { result, shouldReEncrypt } = await store.decryptStringAsync(sealed);
  if (shouldReEncrypt) {
    try {
      await reseal(await store.encryptStringAsync(result));
    } catch (err) {
      console.warn(`${LOG} could not seal a secret again under the new key; the old copy is kept`, { name: errName(err) });
    }
  }
  return result;
}

/**
 * Whether opening failed only because the OS gave no key at this start (Electron says so in the
 * message alone). The bytes are good, so keep them; Electron asks for the key again only when the app restarts.
 */
export function secureStoreBusy(err: unknown): boolean {
  return err instanceof Error && err.message.includes('temporarily unavailable');
}

export async function secureStoreAvailable(store: SecureStore): Promise<boolean> {
  try {
    return await store.isAsyncEncryptionAvailable();
  } catch (err) {
    console.warn(`${LOG} the secure store could not say whether it is available`, { name: errName(err) });
    return false;
  }
}
