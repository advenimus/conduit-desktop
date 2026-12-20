/**
 * The agent activity log on this computer: one AES-256-GCM encrypted record per line, under a
 * random key sealed by the OS secure store, the way the app keeps its other local secrets. Records older than KEEP_DAYS are dropped. When the key cannot be used, new
 * records are kept in memory until the app quits and nothing on disk is touched. A write that fails
 * keeps its record in memory, written ahead of the next one. A line that does not open (cut short by
 * a quit or a failed write, or sealed with another key) is never removed: it counts as unreadable,
 * and the next write starts on a line of its own. A key that opens no line of the log is not its key,
 * so the log is unreadable until the user starts over (sealed-store.ts).
 *
 * Each sealed record also holds a digest of the line before it, so a record taken out of the log or
 * moved shows as a break when the log is read. Dropping old records keeps the lines as written, so a
 * break stays visible; only the first line's link is not checked, which is what dropping old ones does.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseActionRecord, type ActionRecord } from './action-record.js';
import { FILE_MODE, openLine, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';
import { sealedStoreKey, someLineOpens, wholeLines, type SealedStoreDeps, type SealedStoreStatus } from '../secure-store/sealed-store.js';

export const KEEP_DAYS = 90;
export const MEMORY_MAX = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const KEY_FILE = 'agent-activity.key';
const LOG_FILE = 'agent-activity.log';
const AAD = Buffer.from('conduit-agent-activity-v1');
const LOG = '[action-log]';

export type ActionLogStatus = SealedStoreStatus;

export interface ActionLogStoreDeps extends SealedStoreDeps {
  now(): number;
}

export interface ActionLogRead {
  /** Oldest first. */
  readonly records: readonly ActionRecord[];
  /** Lines on disk that do not open: damaged, cut short, or sealed with another key. */
  readonly skipped: number;
  /** Places where a record does not follow the one before it: something was taken out or moved. */
  readonly breaks: number;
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

const DIGEST_CHARS = 22;

/** What the next line names as the one before it. The first line of a new log names none. */
export function lineDigest(line: string | null): string {
  return line === null ? '' : crypto.createHash('sha256').update(line).digest('base64url').slice(0, DIGEST_CHARS);
}

function seal(key: Buffer, record: ActionRecord, previous: string | null): string {
  return sealLine(key, AAD, JSON.stringify({ p: lineDigest(previous), r: record }));
}

interface Opened {
  readonly record: ActionRecord;
  /** The digest of the line before it; null for a line written before lines were linked. */
  readonly previous: string | null;
}

function open(key: Buffer, line: string): Opened | null {
  const text = openLine(key, AAD, line);
  if (text === null) return null;
  try {
    const raw = JSON.parse(text) as { p?: unknown; r?: unknown } | null;
    const previous = typeof raw?.p === 'string' && raw.r !== undefined ? raw.p : null;
    const record = parseActionRecord(previous === null ? raw : raw?.r);
    return record ? { record, previous } : null;
  } catch {
    return null;
  }
}

interface FileRead {
  /** Every line, in order, with its record when it opens. */
  readonly all: ReadonlyArray<{ readonly line: string; readonly record: ActionRecord | null }>;
  readonly lines: ReadonlyArray<{ readonly line: string; readonly record: ActionRecord }>;
  readonly skipped: number;
  readonly breaks: number;
}

/** Every line of the log: the records that open, with how many lines did not and how many links break. */
function readFile(key: Buffer, file: string): FileRead {
  const all: Array<{ line: string; record: ActionRecord | null }> = [];
  const lines: Array<{ line: string; record: ActionRecord }> = [];
  let skipped = 0;
  let breaks = 0;
  let before: string | null = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line === '') continue;
    const opened = open(key, line);
    all.push({ line, record: opened?.record ?? null });
    if (!opened) {
      skipped += 1;
      continue;
    }
    // The first line's link is not checked: it names a line dropped as old, or none.
    if (before !== null && opened.previous !== null && opened.previous !== lineDigest(before)) breaks += 1;
    lines.push({ line, record: opened.record });
    before = line;
  }
  return { all, lines, skipped, breaks };
}

export function createActionLogStore(deps: ActionLogStoreDeps): ActionLogStore {
  const keyFile = () => path.join(deps.dir(), KEY_FILE);
  const logFile = () => path.join(deps.dir(), LOG_FILE);
  let memory: ActionRecord[] = [];
  let prunedAt = Number.NEGATIVE_INFINITY;
  /** The saved records, read and decrypted once; Home polls the log, so it is not read again each time. */
  let loaded: ActionRecord[] | null = null;
  let loadedBreaks = 0;
  let loadedSkipped = 0;
  /** The last line on disk, which the next record links to. */
  let lastLine: string | null = null;
  /** Records a failed write left in memory, written ahead of the next record. */
  let unwritten: ActionRecord[] = [];
  /** A quit or a failed write may have cut the last line short: the next write starts on a line of its own. */
  let endChecked = false;

  const oldest = () => deps.now() - KEEP_DAYS * DAY_MS;
  const exists = (file: string) => fs.existsSync(file);

  const readLines = (): ActionRecord[] => {
    if (loaded) return loaded;
    const open = key.current();
    if (!open || !exists(logFile())) {
      lastLine = null;
      loadedBreaks = 0;
      loadedSkipped = 0;
      return (loaded = []);
    }
    const read = readFile(open, logFile());
    loaded = read.lines.map((l) => l.record);
    loadedBreaks = read.breaks;
    loadedSkipped = read.skipped;
    lastLine = read.lines.at(-1)?.line ?? null;
    return loaded;
  };

  /** Drops records older than KEEP_DAYS. Only records that open can be old: every other line stays. */
  const prune = (): void => {
    prunedAt = deps.now();
    if (readLines().every((r) => r.at >= oldest()) || !exists(logFile())) return;
    // The kept lines are written as they were, so their links (and any break) stay as they are.
    const kept = readFile(key.current() as Buffer, logFile()).all.filter((l) => l.record === null || l.record.at >= oldest());
    writeAtomic(logFile(), kept.map((l) => `${l.line}\n`).join(''));
    loaded = null;
    readLines();
  };

  const key = sealedStoreKey({
    secureStore: deps.secureStore,
    storeUsable: deps.storeUsable,
    keyFile,
    hasSaved: () => exists(logFile()),
    opens: (k) => {
      const opens = someLineOpens(wholeLines(fs.readFileSync(logFile(), 'utf8')), (line) => open(k, line) !== null);
      if (!opens) console.warn(`${LOG} no record of the activity log opens under its key; the log is kept`);
      return opens;
    },
    afterOpen: prune,
    warnings: {
      keyNotOpened: `${LOG} the activity log key could not be opened; the log is kept`,
      notOpened: `${LOG} the activity log could not be opened; activity is kept until the app quits`,
      keyNotMade: `${LOG} could not save to the activity log; activity is kept until the app quits`,
    },
  });
  const ready = (): Promise<ActionLogStatus> => key.status();

  const keep = (record: ActionRecord): void => {
    memory = [...memory, record].slice(-MEMORY_MAX);
  };

  const endLine = (): void => {
    if (endChecked) return;
    if (exists(logFile()) && fs.statSync(logFile()).size > 0) {
      const last = Buffer.alloc(1);
      const fd = fs.openSync(logFile(), 'r');
      try {
        fs.readSync(fd, last, 0, 1, fs.statSync(logFile()).size - 1);
      } finally {
        fs.closeSync(fd);
      }
      if (last[0] !== 0x0a) fs.appendFileSync(logFile(), '\n');
    }
    endChecked = true;
  };

  const writeLine = (sealWith: Buffer, record: ActionRecord): void => {
    endLine();
    if (loaded === null) readLines();
    const line = seal(sealWith, record, lastLine);
    fs.appendFileSync(logFile(), `${line}\n`, { mode: FILE_MODE });
    lastLine = line;
    // In place: copying the whole log on every request would cost more than the request.
    loaded?.push(record);
  };

  const append = async (record: ActionRecord): Promise<void> => {
    if ((await ready()) !== 'saved') return keep(record);
    const pending = [...unwritten, record];
    unwritten = [];
    const open = await key.forWrite();
    if (open === null) {
      pending.forEach(keep);
      return;
    }
    for (const [i, next] of pending.entries()) {
      try {
        writeLine(open, next);
      } catch (err) {
        console.warn(`${LOG} could not save to the activity log; the record is written with the next one`, { name: errName(err) });
        endChecked = false;
        unwritten = pending.slice(i).slice(-MEMORY_MAX);
        return;
      }
    }
  };

  const read = async (): Promise<ActionLogRead> => {
    if ((await ready()) === 'saved' && deps.now() - prunedAt >= PRUNE_EVERY_MS) prune();
    if ((await ready()) !== 'saved') return { records: memory.filter((r) => r.at >= oldest()), skipped: 0, breaks: 0 };
    const records = readLines();
    return { records: unwritten.length === 0 ? records : [...records, ...unwritten], skipped: loadedSkipped, breaks: loadedBreaks };
  };

  const startOver = async (): Promise<void> => {
    if (!(await key.startOver(() => fs.rmSync(logFile(), { force: true })))) return;
    loaded = null;
    lastLine = null;
    loadedBreaks = 0;
    loadedSkipped = 0;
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
