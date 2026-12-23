/**
 * A key made from a password (PBKDF2-SHA256) for backups, exports and the recovery backup. It is made
 * off the main thread, so sessions and chats go on meanwhile. The key lives only while `use` runs and
 * is wiped after it, also when it fails. `use` cannot be async: the key would be wiped under it.
 */

import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { KEY_LEN, PBKDF2_ITERATIONS } from './crypto.js';

const pbkdf2 = promisify(crypto.pbkdf2);

type Sync<T> = T extends PromiseLike<unknown> ? never : T;

export async function withPasswordKey<T>(password: string, salt: Buffer, use: (key: Buffer) => Sync<T>): Promise<T> {
  const key = await pbkdf2(password, salt, PBKDF2_ITERATIONS, KEY_LEN, 'sha256');
  try {
    return use(key);
  } finally {
    key.fill(0);
  }
}
