/**
 * The saved sign-in session on disk, sealed by the OS secure store. Where the key store does not
 * protect it (key-store-rule.ts), nothing is written and any copy is removed: the user signs in again.
 * A copy it protects but gave no key for at this start is kept for the next one, until a new sign-in replaces it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { openSecret, sealSecret } from '../secure-store/secure-store.js';
import { readKeyStore, sealedWithPublicKey, type KeyStoreSource } from '../secure-store/key-store.js';
import { sessionCopyStep, type SavedCopy } from '../secure-store/key-store-rule.js';
import { overwriteFileAtomic } from '../sync/paths.js';

function removeFile(file: string): void {
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

/** A saved session is JSON; sealed bytes never parse as JSON. */
function copyOf(raw: Buffer, platform: NodeJS.Platform): SavedCopy {
  try {
    JSON.parse(raw.toString('utf-8'));
    return 'plain';
  } catch {
    return sealedWithPublicKey(raw, platform) ? 'exposed' : 'sealed';
  }
}

/** `stillWanted` is asked once sealing is done: a sign-out while the store was working must not bring the session back. */
export async function writeSessionFile(
  store: KeyStoreSource,
  platform: NodeJS.Platform,
  file: string,
  text: string,
  stillWanted: () => boolean = () => true,
): Promise<void> {
  if (!(await readKeyStore(store, platform)).usable) {
    removeFile(file);
    return;
  }
  const bytes = await sealSecret(store, text);
  if (!stillWanted()) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  overwriteFileAtomic(file, bytes);
}

/** The saved text, or null when there is none, it was removed, or it waits for a start with a key. Rejects when the file cannot be opened. */
export async function readSessionFile(store: KeyStoreSource, platform: NodeJS.Platform, file: string): Promise<string | null> {
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file);
  const step = sessionCopyStep(await readKeyStore(store, platform), copyOf(raw, platform));
  if (step === 'keep') {
    console.warn('[auth] the key store gave no key at this start; the saved session is kept');
    return null;
  }
  if (step === 'remove') {
    removeFile(file);
    console.info('[auth] a saved session the key store does not protect was removed');
    return null;
  }
  return openSecret(store, raw, (sealed) => overwriteFileAtomic(file, sealed));
}
