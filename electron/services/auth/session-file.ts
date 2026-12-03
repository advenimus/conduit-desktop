/**
 * The saved sign-in session on disk, sealed by the OS secure store. Where the store cannot
 * encrypt, the session is kept unsealed so the user stays signed in.
 */

import fs from 'node:fs';
import path from 'node:path';
import { openSecret, sealSecret, secureStoreAvailable, type SecureStore } from '../secure-store/secure-store.js';

/** `stillWanted` is asked once sealing is done: a sign-out while the store was working must not bring the session back. */
export async function writeSessionFile(store: SecureStore, file: string, text: string, stillWanted: () => boolean = () => true): Promise<void> {
  const bytes = (await secureStoreAvailable(store)) ? await sealSecret(store, text) : Buffer.from(text, 'utf-8');
  if (!stillWanted()) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

/** The saved text, or null when there is none. Rejects when the file cannot be opened. */
export async function readSessionFile(store: SecureStore, file: string): Promise<string | null> {
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file);
  if (!(await secureStoreAvailable(store))) return raw.toString('utf-8');
  return openSecret(store, raw, (sealed) => fs.writeFileSync(file, sealed));
}
