// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActionLogStore, KEEP_DAYS, MEMORY_MAX, type ActionLogStoreDeps } from '../action-log-store.js';
import { buildActionRecord, type ActionRecord } from '../action-record.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 2);
const KEY_FILE = 'agent-activity.key';
const LOG_FILE = 'agent-activity.log';

function record(id: string, at: number, summary: string | null = 'ls -la'): ActionRecord {
  return buildActionRecord({
    id, at, durationMs: 1, userId: 'user-1', caller: 'outside', agentName: 'Claude Code', requestType: 'TerminalExecute',
    toolClass: 'act', vault: { id: '/v/work.conduit', name: 'work', kind: 'personal' }, asset: null, summary,
    approvals: [], outcome: { type: 'Success', payload: null },
  });
}

/** Stands in for the OS secret store: reversible, and refuses what it did not seal. */
function fakeSafeStorage() {
  return {
    available: true,
    isEncryptionAvailable() { return this.available; },
    encryptString: (plain: string) => Buffer.from(`sealed:${Buffer.from(plain).toString('base64')}`),
    decryptString: (sealed: Buffer) => {
      const text = sealed.toString();
      if (!text.startsWith('sealed:')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      return Buffer.from(text.slice('sealed:'.length), 'base64').toString();
    },
  };
}

let dir: string;
let clock: number;
let safeStorage: ReturnType<typeof fakeSafeStorage>;
let usable: boolean;

function deps(): ActionLogStoreDeps {
  return { safeStorage, storeUsable: () => usable, dir: () => dir, now: () => clock };
}

const file = (name: string) => path.join(dir, name);

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-activity-')), 'agent-activity');
  clock = START;
  safeStorage = fakeSafeStorage();
  usable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('the agent activity store', () => {
  it('starts empty on first run and creates its key and log only when needed', () => {
    const store = createActionLogStore(deps());
    expect(store.read()).toEqual({ records: [], skipped: 0 });
    expect(store.status()).toBe('saved');
    store.append(record('a', clock));
    expect(fs.existsSync(file(KEY_FILE))).toBe(true);
    expect(fs.existsSync(file(LOG_FILE))).toBe(true);
  });

  it('keeps records across a restart, oldest first', () => {
    const first = createActionLogStore(deps());
    first.append(record('a', clock));
    first.append(record('b', clock + 1));
    expect(createActionLogStore(deps()).read().records.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('stores nothing readable on disk: the key is sealed by the OS store and each record is encrypted', () => {
    const store = createActionLogStore(deps());
    store.append(record('a', clock, 'Fake-Plain-Marker-31'));
    const onDisk = fs.readFileSync(file(LOG_FILE), 'utf8') + fs.readFileSync(file(KEY_FILE), 'utf8');
    expect(onDisk).not.toContain('Fake-Plain-Marker-31');
    expect(onDisk).not.toContain('Claude Code');
    expect(fs.readFileSync(file(KEY_FILE), 'utf8').startsWith('sealed:')).toBe(true);
  });

  it('is readable only by this user', () => {
    createActionLogStore(deps()).append(record('a', clock));
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(file(LOG_FILE)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(file(KEY_FILE)).mode & 0o777).toBe(0o600);
  });

  describe(`keeps ${KEEP_DAYS} days`, () => {
    it('drops older records when it opens', () => {
      const store = createActionLogStore(deps());
      store.append(record('old', clock));
      store.append(record('edge', clock + DAY));
      store.append(record('new', clock + 50 * DAY));
      clock += (KEEP_DAYS + 1) * DAY;
      expect(createActionLogStore(deps()).read().records.map((r) => r.id)).toEqual(['edge', 'new']);
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n')).toHaveLength(2);
    });

    it('drops them while it stays open too, at most once an hour', () => {
      const store = createActionLogStore(deps());
      store.append(record('old', clock));
      store.append(record('new', clock + 2 * DAY));
      clock += KEEP_DAYS * DAY + 1;
      expect(store.read().records.map((r) => r.id)).toEqual(['new']);
    });

    it('keeps a record exactly 90 days old', () => {
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      clock += KEEP_DAYS * DAY;
      expect(createActionLogStore(deps()).read().records.map((r) => r.id)).toEqual(['a']);
    });
  });

  describe('a damaged log', () => {
    it('skips a line cut short when the app quit mid-write, and the next record still reads', () => {
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      const whole = fs.readFileSync(file(LOG_FILE), 'utf8');
      fs.appendFileSync(file(LOG_FILE), whole.slice(0, 20));
      const reopened = createActionLogStore(deps());
      reopened.append(record('b', clock + 1));
      expect(reopened.read().records.map((r) => r.id)).toEqual(['a', 'b']);
    });

    it('skips lines that are not records and says how many', () => {
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      fs.appendFileSync(file(LOG_FILE), 'garbage\n\nAAAA\n');
      expect(createActionLogStore(deps()).read()).toMatchObject({ records: [{ id: 'a' }], skipped: 2 });
    });
  });

  describe('when the key cannot be used', () => {
    it('keeps records in memory only while the OS secret store is not usable', () => {
      usable = false;
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      expect(store.status()).toBe('not_saved');
      expect(store.read().records.map((r) => r.id)).toEqual(['a']);
      expect(fs.existsSync(dir)).toBe(false);
    });

    it('keeps only the newest records in memory', () => {
      usable = false;
      const store = createActionLogStore(deps());
      for (let i = 0; i < MEMORY_MAX + 3; i += 1) store.append(record(`r${i}`, clock + i));
      const ids = store.read().records.map((r) => r.id);
      expect(ids).toHaveLength(MEMORY_MAX);
      expect(ids[0]).toBe('r3');
    });

    it('leaves a log it cannot unlock alone, keeps new records in memory, and can start over', () => {
      createActionLogStore(deps()).append(record('a', clock));
      fs.writeFileSync(file(KEY_FILE), 'not sealed by this computer');
      const store = createActionLogStore(deps());
      expect(store.status()).toBe('unreadable');
      store.append(record('b', clock + 1));
      expect(store.read().records.map((r) => r.id)).toEqual(['b']);
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n')).toHaveLength(1);

      store.startOver();
      expect(store.status()).toBe('saved');
      expect(createActionLogStore(deps()).read().records.map((r) => r.id)).toEqual(['b']);
    });

    it('treats a log without its key as unreadable', () => {
      createActionLogStore(deps()).append(record('a', clock));
      fs.rmSync(file(KEY_FILE));
      expect(createActionLogStore(deps()).status()).toBe('unreadable');
    });

    it('treats a key file with the wrong contents as unreadable', () => {
      createActionLogStore(deps()).append(record('a', clock));
      for (const bad of ['{"v":1,"key":"c2hvcnQ="}', '{"v":2,"key":""}', '[]', 'null', '{']) {
        fs.writeFileSync(file(KEY_FILE), safeStorage.encryptString(bad));
        expect([bad, createActionLogStore(deps()).status()]).toEqual([bad, 'unreadable']);
      }
    });

    it('does not start over while the log is readable', () => {
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      store.startOver();
      expect(store.read().records.map((r) => r.id)).toEqual(['a']);
    });

    it('keeps records in memory when the folder cannot be written', () => {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.writeFileSync(dir, 'a file where the folder should be');
      const store = createActionLogStore(deps());
      store.append(record('a', clock));
      expect(store.status()).toBe('not_saved');
      expect(store.read().records.map((r) => r.id)).toEqual(['a']);
    });
  });
});
