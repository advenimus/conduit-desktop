/**
 * Local files kept as AES-256-GCM encrypted lines under a random key, the key itself sealed by the
 * OS secure store in a file of its own. Each store binds its lines to itself with its own AAD, so a
 * line copied from another store's file does not open.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openSecret, sealSecret, secureStoreBusy, type SecureStore } from './secure-store.js';

const KEY_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

export function sealLine(key: Buffer, aad: Buffer, text: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** The text of a sealed line; null when the line is damaged, cut short, or not sealed with this key and AAD. */
export function openLine(key: Buffer, aad: Buffer, line: string): string | null {
  try {
    const raw = Buffer.from(line, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
    decipher.setAAD(aad);
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function parseKey(text: string): Buffer | null {
  try {
    const raw: unknown = JSON.parse(text);
    const { v, key } = (raw ?? {}) as { v?: unknown; key?: unknown };
    if (v !== KEY_VERSION || typeof key !== 'string') return null;
    const bytes = Buffer.from(key, 'base64');
    return bytes.length === KEY_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

export function writeAtomic(file: string, data: string | Buffer): void {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', FILE_MODE);
  try {
    fs.writeSync(fd, Buffer.from(data));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(tmp, FILE_MODE);
  fs.renameSync(tmp, file);
}

/** Makes a new random key, seals it with the OS store and saves it, creating the folder only the user can open. */
export async function createLocalKey(store: SecureStore, keyFile: string): Promise<Buffer> {
  const dir = path.dirname(keyFile);
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  fs.chmodSync(dir, DIR_MODE);
  const fresh = crypto.randomBytes(KEY_BYTES);
  writeAtomic(keyFile, await sealSecret(store, JSON.stringify({ v: KEY_VERSION, key: fresh.toString('base64') })));
  return fresh;
}

/**
 * The saved key; null when the OS store cannot open it (logging `warning`) or it is not a key.
 * Rejects when the OS store gave no key at this start (`secureStoreBusy`): the saved key may be fine.
 * The key file is left as it is, so nothing saved under it is lost.
 */
export async function openLocalKey(store: SecureStore, keyFile: string, warning: string): Promise<Buffer | null> {
  try {
    return parseKey(await openSecret(store, fs.readFileSync(keyFile), (sealed) => writeAtomic(keyFile, sealed)));
  } catch (err) {
    if (secureStoreBusy(err)) throw err;
    console.warn(warning, { name: err instanceof Error ? err.name : 'Error' });
    return null;
  }
}
