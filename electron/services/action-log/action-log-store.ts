/**
 * The agent activity log on this computer: one AES-256-GCM encrypted record per line, under a
 * random key sealed by the OS secure store, the way the app keeps its other local secrets. Records older than KEEP_DAYS are dropped. When the key cannot be used, new
 * records are kept in memory until the app quits and nothing on disk is touched. A line cut short
 * when the app quit mid-write is removed the next time the log opens.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseActionRecord, type ActionRecord } from './action-record.js';
import { openSecret, sealSecret, secureStoreAvailable, type SecureStore } from '../secure-store/secure-store.js';

export const KEEP_DAYS = 90;
export const MEMORY_MAX = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const KEY_FILE = 'agent-activity.key';
const LOG_FILE = 'agent-activity.log';
const KEY_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD = Buffer.from('conduit-agent-activity-v1');
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const LOG = '[action-log]';

/** saved: on disk, encrypted. not_saved: the OS secret store is not usable here. unreadable: the saved log's key cannot be opened. */
export type ActionLogStatus = 'saved' | 'not_saved' | 'unreadable';

export interface ActionLogStoreDeps {
  readonly secureStore: SecureStore;
  /** False when the OS secret store is missing or weak (a Linux desktop with no keyring). */
  storeUsable(): Promise<boolean>;
  dir(): string;
  now(): number;
}

export interface ActionLogRead {
  /** Oldest first. */
  readonly records: readonly ActionRecord[];
  /** Damaged lines on disk, or removed from it since the app started. */
  readonly skipped: number;
}

/** Every call runs after the calls made before it, so records land in the order they came. Append never rejects. */
export interface ActionLogStore {
  status(): Promise<ActionLogStatus>;
  append(record: ActionRecord): Promise<void>;
  read(): Promise<ActionLogRead>;
  /** Only while unreadable: removes the log no key opens and starts a new one with what is in memory. */
  startOver(): Promise<void>;
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

function seal(key: Buffer, record: ActionRecord): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function open(key: Buffer, line: string): ActionRecord | null {
  try {
    const raw = Buffer.from(line, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const text = Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
    return parseActionRecord(JSON.parse(text));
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

function writeAtomic(file: string, data: string | Buffer): void {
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

export function createActionLogStore(deps: ActionLogStoreDeps): ActionLogStore {
  const keyFile = () => path.join(deps.dir(), KEY_FILE);
  const logFile = () => path.join(deps.dir(), LOG_FILE);
  let state: ActionLogStatus | null = null;
  let key: Buffer | null = null;
  let memory: ActionRecord[] = [];
  let prunedAt = Number.NEGATIVE_INFINITY;
  /** Damaged lines removed while pruning since the app started. */
  let dropped = 0;
  /** The saved records, read and decrypted once; Home polls the log, so it is not read again each time. */
  let loaded: ActionRecord[] | null = null;

  const oldest = () => deps.now() - KEEP_DAYS * DAY_MS;
  const exists = (file: string) => fs.existsSync(file);

  const createKey = async (): Promise<Buffer> => {
    fs.mkdirSync(deps.dir(), { recursive: true, mode: DIR_MODE });
    fs.chmodSync(deps.dir(), DIR_MODE);
    const fresh = crypto.randomBytes(KEY_BYTES);
    writeAtomic(keyFile(), await sealSecret(deps.secureStore, JSON.stringify({ v: KEY_VERSION, key: fresh.toString('base64') })));
    return fresh;
  };

  const openKey = async (): Promise<ActionLogStatus> => {
    if (exists(keyFile())) {
      try {
        key = parseKey(await openSecret(deps.secureStore, fs.readFileSync(keyFile()), (sealed) => writeAtomic(keyFile(), sealed)));
      } catch (err) {
        console.warn(`${LOG} the activity log key could not be opened; the log is kept`, { name: errName(err) });
      }
      return key ? 'saved' : 'unreadable';
    }
    // A log whose key is gone can never be read again; it is kept until the user starts over.
    return exists(logFile()) ? 'unreadable' : 'saved';
  };

  const readLines = (): { records: ActionRecord[]; skipped: number } => {
    if (loaded) return { records: loaded, skipped: 0 };
    if (!key || !exists(logFile())) return { records: (loaded = []), skipped: 0 };
    const records: ActionRecord[] = [];
    let skipped = 0;
    for (const line of fs.readFileSync(logFile(), 'utf8').split('\n')) {
      if (line === '') continue;
      const record = open(key, line);
      if (record) records.push(record);
      else skipped += 1;
    }
    loaded = records;
    return { records, skipped };
  };

  const prune = (): void => {
    prunedAt = deps.now();
    const { records, skipped } = readLines();
    const kept = records.filter((r) => r.at >= oldest());
    loaded = kept;
    if (kept.length === records.length && skipped === 0) return;
    if (skipped > 0) console.warn(`${LOG} removed damaged activity records`, { count: skipped });
    dropped += skipped;
    writeAtomic(logFile(), kept.map((r) => `${seal(key as Buffer, r)}\n`).join(''));
  };

  const ready = async (): Promise<ActionLogStatus> => {
    if (state !== null) return state;
    try {
      state = (await deps.storeUsable()) && (await secureStoreAvailable(deps.secureStore)) ? await openKey() : 'not_saved';
      if (state === 'saved') prune();
    } catch (err) {
      console.warn(`${LOG} the activity log could not be opened; activity is kept until the app quits`, { name: errName(err) });
      state = 'not_saved';
    }
    return state;
  };

  const keep = (record: ActionRecord): void => {
    memory = [...memory, record].slice(-MEMORY_MAX);
  };

  const writeLine = async (record: ActionRecord): Promise<void> => {
    key ??= await createKey();
    fs.appendFileSync(logFile(), `${seal(key, record)}\n`, { mode: FILE_MODE });
    // In place: copying the whole log on every request would cost more than the request.
    loaded?.push(record);
  };

  const append = async (record: ActionRecord): Promise<void> => {
    if ((await ready()) !== 'saved') return keep(record);
    try {
      await writeLine(record);
    } catch (err) {
      console.warn(`${LOG} could not save to the activity log; activity is kept until the app quits`, { name: errName(err) });
      state = 'not_saved';
      keep(record);
    }
  };

  const read = async (): Promise<ActionLogRead> => {
    if ((await ready()) === 'saved' && deps.now() - prunedAt >= PRUNE_EVERY_MS) prune();
    if (state !== 'saved') return { records: memory.filter((r) => r.at >= oldest()), skipped: 0 };
    const { records, skipped } = readLines();
    return { records, skipped: skipped + dropped };
  };

  const startOver = async (): Promise<void> => {
    if ((await ready()) !== 'unreadable') return;
    for (const file of [logFile(), keyFile()]) fs.rmSync(file, { force: true });
    key = null;
    loaded = null;
    state = 'saved';
    const held = memory;
    memory = [];
    for (const record of held) await append(record);
  };

  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run);
    tail = next.catch(() => undefined);
    return next;
  };

  return {
    status: () => inTurn(ready),
    append: (record) => inTurn(() => append(record)),
    read: () => inTurn(read),
    startOver: () => inTurn(startOver),
  };
}
