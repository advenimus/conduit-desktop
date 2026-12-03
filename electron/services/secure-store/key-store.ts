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

export async function readKeyStore(store: KeyStoreSource, platform: NodeJS.Platform): Promise<KeyStoreVerdict> {
  const backend = keyStoreBackend(store, platform);
  return judgeKeyStore({ platform, available: await secureStoreAvailable(store), backend });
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
