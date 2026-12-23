// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActionLogStore, KEEP_DAYS, MEMORY_MAX, type ActionLogStoreDeps } from '../action-log-store.js';
import { buildActionRecord, type ActionRecord } from '../action-record.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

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

let dir: string;
let clock: number;
let secureStore: FakeSecureStore;
let usable: boolean;

function deps(): ActionLogStoreDeps {
  return { secureStore, storeUsable: async () => usable, dir: () => dir, now: () => clock };
}

const open = () => createActionLogStore(deps());
const ids = async (store = open()) => (await store.read()).records.map((r) => r.id);
const file = (name: string) => path.join(dir, name);

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-activity-')), 'agent-activity');
  clock = START;
  secureStore = fakeSecureStore();
  usable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('the agent activity store', () => {
  it('starts empty on first run and creates its key and log only when needed', async () => {
    const store = open();
    expect(await store.read()).toEqual({ records: [], skipped: 0, breaks: 0 });
    expect(await store.status()).toBe('saved');
    await store.append(record('a', clock));
    expect(fs.existsSync(file(KEY_FILE))).toBe(true);
    expect(fs.existsSync(file(LOG_FILE))).toBe(true);
  });

  it('keeps records across a restart, oldest first', async () => {
    const first = open();
    await first.append(record('a', clock));
    await first.append(record('b', clock + 1));
    expect(await ids()).toEqual(['a', 'b']);
  });

  it('shows a record written after the log was first read', async () => {
    const store = open();
    await store.append(record('a', clock));
    expect(await ids(store)).toEqual(['a']);
    await store.append(record('b', clock + 1));
    expect(await ids(store)).toEqual(['a', 'b']);
  });

  it('writes records in the order they came, even while its key is still being opened', async () => {
    await open().append(record('a', clock));
    const store = open();
    // Not awaited: the socket server hands records over without waiting.
    void store.append(record('b', clock + 1));
    void store.append(record('c', clock + 2));
    expect(await ids(store)).toEqual(['a', 'b', 'c']);
    expect(await ids()).toEqual(['a', 'b', 'c']);
  });

  it('opens the key only once however many records arrive at the same time', async () => {
    await open().append(record('a', clock));
    secureStore.opens = 0;
    const store = open();
    await Promise.all([store.append(record('b', clock + 1)), store.append(record('c', clock + 2)), store.read(), store.status()]);
    expect(secureStore.opens).toBe(1);
  });

  it('stores nothing readable on disk: the key is sealed by the OS store and each record is encrypted', async () => {
    await open().append(record('a', clock, 'Fake-Plain-Marker-31'));
    const onDisk = fs.readFileSync(file(LOG_FILE), 'utf8') + fs.readFileSync(file(KEY_FILE), 'utf8');
    expect(onDisk).not.toContain('Fake-Plain-Marker-31');
    expect(onDisk).not.toContain('Claude Code');
    expect(fs.readFileSync(file(KEY_FILE), 'utf8').startsWith('k1:')).toBe(true);
  });

  it('reads a log whose key was sealed by an earlier version of the app', async () => {
    await open().append(record('a', clock));
    const keyBefore = fs.readFileSync(file(KEY_FILE));
    expect(await ids()).toEqual(['a']);
    expect(fs.readFileSync(file(KEY_FILE))).toEqual(keyBefore);
  });

  it('seals its key again when the OS store moves to a new key, and the log still reads', async () => {
    await open().append(record('a', clock));
    secureStore.rotate();
    expect(await ids()).toEqual(['a']);
    expect(fs.readFileSync(file(KEY_FILE), 'utf8').startsWith('k2:')).toBe(true);
    expect(fs.statSync(file(KEY_FILE)).mode & 0o777).toBe(0o600);
    expect(await ids()).toEqual(['a']);
  });

  it('is readable only by this user, even in a folder that was open to others', async () => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    fs.chmodSync(dir, 0o755);
    await open().append(record('a', clock));
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(file(LOG_FILE)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(file(KEY_FILE)).mode & 0o777).toBe(0o600);
  });

  describe(`keeps ${KEEP_DAYS} days`, () => {
    it('drops older records when it opens', async () => {
      const store = open();
      await store.append(record('old', clock));
      await store.append(record('edge', clock + DAY));
      await store.append(record('new', clock + 50 * DAY));
      clock += (KEEP_DAYS + 1) * DAY;
      expect(await ids()).toEqual(['edge', 'new']);
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n')).toHaveLength(2);
      expect(await open().read()).toMatchObject({ records: [{ id: 'edge' }, { id: 'new' }], skipped: 0 });
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('drops them while it stays open too, at most once an hour', async () => {
      const store = open();
      await store.append(record('old', clock));
      await store.append(record('new', clock + 2 * DAY));
      clock += KEEP_DAYS * DAY + 1;
      expect(await ids(store)).toEqual(['new']);
    });

    it('checks again only once an hour has passed since the last check', async () => {
      const store = open();
      await store.append(record('a', clock - KEEP_DAYS * DAY + 10 * 60_000));
      clock += 30 * 60_000;
      expect(await ids(store)).toEqual(['a']);
      clock += 30 * 60_000 - 1;
      expect(await ids(store)).toEqual(['a']);
      clock += 1;
      expect((await store.read()).records).toEqual([]);
    });

    it('leaves the file alone when nothing is old', async () => {
      await open().append(record('a', clock));
      const before = fs.statSync(file(LOG_FILE)).ino;
      clock += DAY;
      await open().read();
      expect(fs.statSync(file(LOG_FILE)).ino).toBe(before);
    });

    it('drops old records kept in memory too', async () => {
      usable = false;
      const store = open();
      await store.append(record('a', clock));
      clock += KEEP_DAYS * DAY;
      expect(await ids(store)).toEqual(['a']);
      clock += 1;
      expect((await store.read()).records).toEqual([]);
    });

    it('keeps a record exactly 90 days old', async () => {
      await open().append(record('a', clock));
      clock += KEEP_DAYS * DAY;
      expect(await ids()).toEqual(['a']);
    });
  });

  describe('tamper evidence', () => {
    const lines = () => fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n');
    const write = (kept: string[]) => fs.writeFileSync(file(LOG_FILE), kept.map((l) => `${l}\n`).join(''));

    it('reads an untouched log with no breaks', async () => {
      const store = open();
      for (const id of ['a', 'b', 'c']) await store.append(record(id, clock));
      expect(await open().read()).toMatchObject({ breaks: 0 });
      expect(await store.read()).toMatchObject({ breaks: 0 });
    });

    it('notices a record taken out of the middle, and still reads the rest', async () => {
      const store = open();
      for (const id of ['a', 'b', 'c']) await store.append(record(id, clock));
      const [a, , c] = lines();
      write([a, c]);
      expect(await open().read()).toMatchObject({ records: [{ id: 'a' }, { id: 'c' }], breaks: 1 });
    });

    it('notices records put in another order', async () => {
      const store = open();
      for (const id of ['a', 'b', 'c']) await store.append(record(id, clock));
      const [a, b, c] = lines();
      write([a, c, b]);
      expect((await open().read()).breaks).toBe(2);
    });

    it('keeps noticing after old records are dropped', async () => {
      const store = open();
      await store.append(record('old', clock));
      for (const id of ['a', 'b', 'c']) await store.append(record(id, clock + 10 * DAY));
      const [old, a, , c] = lines();
      write([old, a, c]);
      clock += (KEEP_DAYS + 1) * DAY;
      expect(await open().read()).toMatchObject({ records: [{ id: 'a' }, { id: 'c' }], breaks: 1 });
      expect(await open().read()).toMatchObject({ breaks: 1 });
    });

    it('does not count dropping the oldest records as a break', async () => {
      const store = open();
      await store.append(record('old', clock));
      await store.append(record('new', clock + 10 * DAY));
      clock += (KEEP_DAYS + 1) * DAY;
      expect(await open().read()).toMatchObject({ records: [{ id: 'new' }], breaks: 0 });
      const reopened = open();
      await reopened.append(record('newer', clock));
      expect(await open().read()).toMatchObject({ breaks: 0 });
    });
  });

  describe('a damaged log', () => {
    it('skips a line cut short when the app quit mid-write, and the next record still reads', async () => {
      await open().append(record('a', clock));
      const whole = fs.readFileSync(file(LOG_FILE), 'utf8');
      fs.appendFileSync(file(LOG_FILE), whole.slice(0, 20));
      const reopened = open();
      await reopened.append(record('b', clock + 1));
      expect(await ids(reopened)).toEqual(['a', 'b']);
    });

    it('keeps lines that are not records and counts them as unreadable', async () => {
      await open().append(record('a', clock));
      fs.appendFileSync(file(LOG_FILE), 'garbage\n\nAAAA\n');
      const store = open();
      expect(await store.read()).toMatchObject({ records: [{ id: 'a' }], skipped: 2 });
      await store.append(record('b', clock + 1));
      expect(await open().read()).toMatchObject({ records: [{ id: 'a' }, { id: 'b' }], skipped: 2, breaks: 0 });
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').split('\n').filter(Boolean)).toHaveLength(4);
    });

    it('drops only old records when it cleans up, never a line that does not open', async () => {
      await open().append(record('old', clock));
      fs.appendFileSync(file(LOG_FILE), 'garbage\n');
      clock += (KEEP_DAYS + 1) * DAY;
      const store = open();
      await store.append(record('new', clock));
      expect(await store.read()).toMatchObject({ records: [{ id: 'new' }], skipped: 1 });
      expect(fs.readFileSync(file(LOG_FILE), 'utf8')).toContain('garbage\n');
    });

    it('opens a log whose only line was cut short by a quit, and the next record reads', async () => {
      await open().append(record('a', clock));
      const whole = fs.readFileSync(file(LOG_FILE), 'utf8');
      fs.writeFileSync(file(LOG_FILE), whole.slice(0, 20));
      const store = open();
      expect(await store.status()).toBe('saved');
      await store.append(record('b', clock + 1));
      expect(await open().read()).toMatchObject({ records: [{ id: 'b' }], skipped: 1 });
    });

    it('starts empty when the log file was removed by hand', async () => {
      await open().append(record('a', clock));
      fs.rmSync(file(LOG_FILE));
      expect(await open().read()).toEqual({ records: [], skipped: 0, breaks: 0 });
    });
  });

  describe('when the key cannot be used', () => {
    it('keeps records in memory only while the OS secret store is not usable', async () => {
      usable = false;
      const store = open();
      await store.append(record('a', clock));
      expect(await store.status()).toBe('not_saved');
      expect(await ids(store)).toEqual(['a']);
      expect(fs.existsSync(dir)).toBe(false);
    });

    it('keeps records in memory only while the OS store says it cannot encrypt', async () => {
      secureStore.available = false;
      const store = open();
      await store.append(record('a', clock));
      expect(await store.status()).toBe('not_saved');
      expect(fs.existsSync(dir)).toBe(false);
    });

    it('keeps only the newest records in memory', async () => {
      usable = false;
      const store = open();
      for (let i = 0; i < MEMORY_MAX + 3; i += 1) await store.append(record(`r${i}`, clock + i));
      const kept = await ids(store);
      expect(kept).toHaveLength(MEMORY_MAX);
      expect(kept[0]).toBe('r3');
    });

    it('leaves a log it cannot unlock alone, keeps new records in memory, and can start over', async () => {
      await open().append(record('a', clock));
      fs.writeFileSync(file(KEY_FILE), 'not sealed by this computer');
      const store = open();
      expect(await store.status()).toBe('unreadable');
      await store.append(record('b', clock + 1));
      expect(await ids(store)).toEqual(['b']);
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n')).toHaveLength(1);

      await store.startOver();
      expect(await store.status()).toBe('saved');
      expect(fs.readFileSync(file(LOG_FILE), 'utf8').trim().split('\n')).toHaveLength(1);
      expect(await open().read()).toMatchObject({ records: [{ id: 'b' }], skipped: 0 });
      expect(console.warn).toHaveBeenCalledWith('[action-log] the activity log key could not be opened; the log is kept', { name: 'Error' });
    });

    it('treats a log no record of which opens under its key as unreadable, and never cleans it', async () => {
      await open().append(record('a', clock));
      await open().append(record('b', clock + 1));
      const before = fs.readFileSync(file(LOG_FILE), 'utf8');
      // A key that opens, but not the one the log was sealed with (a restored or swapped key file).
      const ownDir = dir;
      dir = path.join(path.dirname(ownDir), 'another-install');
      await open().append(record('other', clock + 2));
      const otherKey = fs.readFileSync(file(KEY_FILE));
      dir = ownDir;
      fs.writeFileSync(file(KEY_FILE), otherKey);
      clock += (KEEP_DAYS + 1) * DAY;

      const store = open();
      expect(await store.status()).toBe('unreadable');
      await store.append(record('c', clock));
      expect(await ids(store)).toEqual(['c']);
      expect(fs.readFileSync(file(LOG_FILE), 'utf8')).toBe(before);
      expect(console.warn).toHaveBeenCalledWith('[action-log] no record of the activity log opens under its key; the log is kept');
    });

    it('treats a log without its key as unreadable, and can start over from it', async () => {
      await open().append(record('a', clock));
      fs.rmSync(file(KEY_FILE));
      const store = open();
      expect(await store.status()).toBe('unreadable');
      await store.startOver();
      expect([await store.status(), fs.existsSync(file(LOG_FILE))]).toEqual(['saved', false]);
    });

    it('treats a key file with the wrong contents as unreadable', async () => {
      await open().append(record('a', clock));
      const goodKey = Buffer.alloc(32, 7).toString('base64');
      for (const bad of ['{"v":1,"key":"c2hvcnQ="}', `{"v":2,"key":"${goodKey}"}`, '{"v":1,"key":123}', '[]', 'null', '{']) {
        fs.writeFileSync(file(KEY_FILE), await secureStore.encryptStringAsync(bad));
        expect([bad, await open().status()]).toEqual([bad, 'unreadable']);
      }
    });

    it('does not start over while the log is readable', async () => {
      const store = open();
      await store.append(record('a', clock));
      await store.startOver();
      expect(await ids(store)).toEqual(['a']);
    });

    it('keeps the record of a write that failed in memory, shown with the rest, and writes it ahead of the next one', async () => {
      const store = open();
      await store.append(record('a', clock));
      fs.chmodSync(file(LOG_FILE), 0o400);
      await store.append(record('b', clock + 1));
      expect(await store.status()).toBe('saved');
      expect(await ids(store)).toEqual(['a', 'b']);
      expect(console.warn).toHaveBeenCalledWith('[action-log] could not save to the activity log; the record is written with the next one', { name: 'Error' });

      fs.chmodSync(file(LOG_FILE), 0o600);
      await store.append(record('c', clock + 2));
      expect(await store.read()).toEqual({ records: [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' }), expect.objectContaining({ id: 'c' })], skipped: 0, breaks: 0 });
      expect(await open().read()).toMatchObject({ skipped: 0, breaks: 0 });
      expect(await ids()).toEqual(['a', 'b', 'c']);
    });

    it('starts the next record on a line of its own after a write cut a line short, with no break in the links', async () => {
      const store = open();
      await store.append(record('a', clock));
      const write = fs.appendFileSync;
      const cut = vi.spyOn(fs, 'appendFileSync').mockImplementationOnce((target, data, options) => {
        write(target, String(data).slice(0, 20), options as fs.WriteFileOptions);
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      });
      await store.append(record('b', clock + 1));
      cut.mockRestore();
      await store.append(record('c', clock + 2));
      expect(await open().read()).toMatchObject({ records: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], breaks: 0 });
    });

    it('keeps records in memory when the folder cannot be written', async () => {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.writeFileSync(dir, 'a file where the folder should be');
      const store = open();
      await store.append(record('a', clock));
      expect(await store.status()).toBe('not_saved');
      expect(await ids(store)).toEqual(['a']);
      expect(console.warn).toHaveBeenCalledWith('[action-log] could not save to the activity log; activity is kept until the app quits', { name: 'Error' });
    });

    it('keeps records in memory when the OS store cannot seal a new key', async () => {
      secureStore.encryptFails = true;
      const store = open();
      await store.append(record('a', clock));
      expect(await store.status()).toBe('not_saved');
      expect(await ids(store)).toEqual(['a']);
      expect(fs.existsSync(file(KEY_FILE))).toBe(false);
    });

    it('keeps records in memory when the log cannot even be opened', async () => {
      const store = createActionLogStore({ ...deps(), storeUsable: async () => { throw 'keyring gone'; } });
      await store.append(record('a', clock));
      expect(await store.status()).toBe('not_saved');
      expect(await ids(store)).toEqual(['a']);
      expect(console.warn).toHaveBeenCalledWith('[action-log] the activity log could not be opened; activity is kept until the app quits', { name: 'Error' });
    });
  });
});
