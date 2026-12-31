/** Reads the facts about this computer's key store, fresh on every call, and judges them. */

import { judgeKeyStore, keyStoreNote, type KeyStoreNote, type KeyStoreVerdict } from './key-store-rule.js';
import { secureStoreAvailable, type SecureStore } from './secure-store.js';

export type KeyStoreSource = SecureStore & { getSelectedStorageBackend?(): string };

export function keyStoreBackend(store: KeyStoreSource, platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'keychain';
  if (platform === 'win32') return 'dpapi';
  try {
    return store.getSelectedStorageBackend?.() ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The tag on what Chromium seals on Linux when the keyring gives it no key. That key is the same in every copy of Chromium. */
const LINUX_PUBLIC_KEY_TAG = 'v10';

/** What the check below seals. It is thrown away. */
export const KEY_CHECK_TEXT = 'key check';

/** Whether anyone can open these sealed bytes. macOS and Windows use the same tag for a key of their own. */
export function sealedWithPublicKey(sealed: Buffer, platform: NodeJS.Platform): boolean {
  if (platform === 'darwin' || platform === 'win32') return false;
  return sealed.toString('latin1', 0, LINUX_PUBLIC_KEY_TAG.length) === LINUX_PUBLIC_KEY_TAG;
}

/** The OS store says it is available even when it gave no key (a cancelled or refused prompt), so this seals something to see. */
async function givesKey(store: KeyStoreSource, platform: NodeJS.Platform): Promise<boolean> {
  try {
    return !sealedWithPublicKey(await store.encryptStringAsync(KEY_CHECK_TEXT), platform);
  } catch {
    return false;
  }
}

export async function readKeyStore(store: KeyStoreSource, platform: NodeJS.Platform): Promise<KeyStoreVerdict> {
  const backend = keyStoreBackend(store, platform);
  const verdict = judgeKeyStore({ platform, available: await secureStoreAvailable(store), backend });
  if (!verdict.usable || (await givesKey(store, platform))) return verdict;
  return { usable: false, reason: 'no-key', backend };
}

/** One per start: `take()` gives the note the first time the key store does not protect secrets, then null. */
export function keyStoreNoteOnce(store: KeyStoreSource, platform: NodeJS.Platform): { take(): Promise<KeyStoreNote | null> } {
  let given = false;
  return {
    async take() {
      if (given) return null;
      const note = keyStoreNote(await readKeyStore(store, platform), platform);
      if (note !== null) given = true;
      return note;
    },
  };
}
