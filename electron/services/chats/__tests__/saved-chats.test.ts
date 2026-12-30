// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSavedChats, type SavedChatsDeps } from '../saved-chats.js';
import type { ChatEvent } from '../chat-events.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const START = Date.UTC(2026, 11, 3);
const KEY_FILE = 'chats.key';
const OWNER = 'user-1';
const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OTHER_CHAT = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';

const hello: ChatEvent = { type: 'user_message', text: 'Restart the web server on prod-web-1' };
const reply: ChatEvent = { type: 'text_delta', text: 'Restarting it now.' };
const done: ChatEvent = { type: 'turn_ended', outcome: 'done' };

let dir: string;
let clock: number;
let secureStore: FakeSecureStore;
let usable: boolean;

function deps(): SavedChatsDeps {
  return { secureStore, storeUsable: async () => usable, dir: () => dir, now: () => clock };
}

const open = () => createSavedChats(deps());
const header = (chatId = CHAT, ownerId: string | null = OWNER) => ({ chatId, provider: 'claude' as const, ownerId, createdAt: clock });
const chatFile = (chatId = CHAT) => path.join(dir, `${chatId}.chat`);

async function saved(store: ReturnType<typeof open>, events: ChatEvent[], chatId = CHAT, ownerId: string | null = OWNER) {
  store.begin(header(chatId, ownerId));
  for (const event of events) await store.append(chatId, event);
}

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chats-')), 'saved');
  clock = START;
  secureStore = fakeSecureStore();
  usable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('the saved chats store', () => {
  it('keeps a chat across a restart, its events in the order they came', async () => {
    await saved(open(), [hello, reply, done]);
    const chat = await open().read(CHAT, OWNER);
    expect(chat).toEqual({ header: header(), events: [hello, reply, done], skipped: 0 });
  });

  it('saves the chat encrypted, under a key sealed by the OS secure store, in files only the user can open', async () => {
    await saved(open(), [hello, reply]);
    const onDisk = fs.readFileSync(chatFile(), 'utf8');
    expect(onDisk).not.toContain('prod-web-1');
    expect(onDisk).not.toContain('Restarting');
    expect(onDisk).not.toContain('user_message');
    expect(onDisk).not.toContain(OWNER);
    expect(onDisk.trim().split('\n')).toHaveLength(3);
    expect(fs.readFileSync(path.join(dir, KEY_FILE), 'latin1')).toMatch(/^k1:/);
    expect(secureStore.seals).toBe(1);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(chatFile()).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, KEY_FILE)).mode & 0o777).toBe(0o600);
  });

  it('opens saved chats with the sealed key, asking for no password', async () => {
    await saved(open(), [hello]);
    const opensBefore = secureStore.opens;
    expect((await open().read(CHAT, OWNER))?.events).toEqual([hello]);
    expect(secureStore.opens).toBe(opensBefore + 1);
  });

  it('writes no file for a chat until its first event', async () => {
    const store = open();
    store.begin(header());
    expect(await store.list(OWNER)).toEqual({ chats: [], damaged: 0 });
    expect(fs.existsSync(chatFile())).toBe(false);
  });

  it('saves what is told of a chat from an earlier run that nobody opened since', async () => {
    await saved(open(), [hello, done]);
    const note: ChatEvent = { type: 'memory_undone', id: 'n-1' };
    await open().append(CHAT, note);
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, done, note], skipped: 0 });
  });

  it('does not save an event for a chat that was never begun', async () => {
    const store = open();
    await store.append(CHAT, hello);
    expect(fs.existsSync(chatFile())).toBe(false);
    expect(await store.read(CHAT, OWNER)).toBeNull();
    expect(await store.status()).toBe('saved');
    expect(console.warn).toHaveBeenCalledWith('[chats] an event came for a chat that was never begun; it is not saved');
  });

  it('adds to a saved chat after a clean restart with no blank line in between', async () => {
    await saved(open(), [hello]);
    const after = open();
    after.begin(header());
    await after.append(CHAT, reply);
    await after.append(CHAT, done);
    const lines = fs.readFileSync(chatFile(), 'utf8').split('\n');
    expect(lines.slice(0, -1).every((l) => l !== '')).toBe(true);
    expect(lines.at(-1)).toBe('');
    expect((await open().read(CHAT, OWNER))?.events).toEqual([hello, reply, done]);
  });

  it('adds to a chat file a crash left empty', async () => {
    fs.mkdirSync(dir, { recursive: true });
    await saved(open(), [hello], OTHER_CHAT);
    fs.writeFileSync(chatFile(), '');
    const store = open();
    store.begin(header());
    await store.append(CHAT, reply);
    expect(await store.status()).toBe('saved');
    expect(await open().read(CHAT, OWNER)).toBeNull();
    expect(fs.readFileSync(chatFile(), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('skips a header line that comes again', async () => {
    await saved(open(), [hello]);
    const first = fs.readFileSync(chatFile(), 'utf8').split('\n')[0];
    fs.appendFileSync(chatFile(), `${first}\n`);
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello], skipped: 1 });
  });

  it('lists only chat files, leaving out anything else in its folder', async () => {
    await saved(open(), [hello]);
    fs.writeFileSync(path.join(dir, 'notes.chat'), 'x');
    fs.writeFileSync(path.join(dir, `${CHAT}.chat.tmp`), 'x');
    expect(await open().list(OWNER)).toMatchObject({ chats: [{ header: header() }], damaged: 0 });
  });

  it('opens nothing for a chat id it refuses', async () => {
    await saved(open(), [hello]);
    const store = open();
    const opens = secureStore.opens;
    expect(await store.read('not-a-chat', OWNER)).toBeNull();
    expect(secureStore.opens).toBe(opens);
  });

  it('saves nothing more for a chat once it is deleted', async () => {
    const store = open();
    await saved(store, [hello]);
    await store.remove(CHAT, OWNER);
    await store.append(CHAT, reply);
    expect(fs.existsSync(chatFile())).toBe(false);
    expect(await store.read(CHAT, OWNER)).toBeNull();
  });

  it('writes events in the order they came, even while its key is still being opened', async () => {
    await saved(open(), [hello]);
    const store = open();
    store.begin(header());
    void store.append(CHAT, reply);
    void store.append(CHAT, done);
    expect((await store.read(CHAT, OWNER))?.events).toEqual([hello, reply, done]);
  });

  it('keeps every event saved before a crash cut the last line short, and adds new ones after it', async () => {
    await saved(open(), [hello, reply]);
    const whole = fs.readFileSync(chatFile(), 'utf8');
    const lastLine = whole.trim().split('\n').at(-1) as string;
    fs.appendFileSync(chatFile(), lastLine.slice(0, 20));

    const after = open();
    after.begin(header());
    await after.append(CHAT, done);
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply, done], skipped: 1 });
  });

  it('skips a damaged line and keeps the rest of the chat', async () => {
    await saved(open(), [hello, reply, done]);
    const lines = fs.readFileSync(chatFile(), 'utf8').split('\n');
    lines[2] = `${lines[2].slice(0, 10)}AAAA${lines[2].slice(14)}`;
    fs.writeFileSync(chatFile(), lines.join('\n'));
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, done], skipped: 1 });
  });

  it('opens a chat saved with pointers to a chat on the other provider, leaving the pointers out', async () => {
    const from = { type: 'continued', from: OTHER_CHAT, provider: 'codex', name: 'Backups' } as unknown as ChatEvent;
    const to = { type: 'continued', to: OTHER_CHAT, provider: 'codex' } as unknown as ChatEvent;
    await saved(open(), [from, hello, reply, done, to]);
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply, done], skipped: 2 });
  });

  it('does not open a line copied in from another chat', async () => {
    const store = open();
    await saved(store, [hello]);
    await saved(store, [reply], OTHER_CHAT);
    const foreign = fs.readFileSync(chatFile(OTHER_CHAT), 'utf8').trim().split('\n')[1];
    fs.appendFileSync(chatFile(), `${foreign}\n`);
    expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello], skipped: 1 });
  });

  it('shows nobody a chat whose header is damaged, and counts it in the list', async () => {
    await saved(open(), [hello]);
    const lines = fs.readFileSync(chatFile(), 'utf8').split('\n');
    fs.writeFileSync(chatFile(), ['damaged', ...lines.slice(1)].join('\n'));
    const store = open();
    expect(await store.read(CHAT, OWNER)).toBeNull();
    expect(await store.list(OWNER)).toEqual({ chats: [], damaged: 1 });
  });

  it.each([
    ['one', CHAT, OTHER_CHAT],
    ['other', OTHER_CHAT, CHAT],
  ])('lists, reads and saves its chats when the file of the %s cannot be read, and counts that one', async (_which, broken, fine) => {
    const before = open();
    await saved(before, [hello], broken);
    await saved(before, [hello], fine);
    fs.chmodSync(chatFile(broken), 0o000);
    const store = open();
    expect(await store.status()).toBe('saved');
    expect(await store.list(OWNER)).toMatchObject({ chats: [{ header: header(fine) }], damaged: 1 });
    expect(await store.some((chat) => chat.header.chatId === fine)).toBe(true);
    await saved(store, [reply], fine);
    expect((await open().read(fine, OWNER))?.events).toEqual([hello, reply]);
  });

  it('keeps chats until the app quits when no chat file can be read, so none is written under a key that may not be theirs', async () => {
    await saved(open(), [hello]);
    fs.chmodSync(chatFile(), 0o000);
    expect(await open().status()).toBe('not_saved');
  });

  describe('who a chat belongs to', () => {
    const wholeReads = () => {
      const readFile = vi.spyOn(fs, 'readFileSync');
      return () => readFile.mock.calls.filter(([file]) => String(file).endsWith('.chat')).length;
    };

    it('is told without reading the whole chat', async () => {
      await saved(open(), [hello, reply, done]);
      const store = open();
      const reads = wholeReads();
      expect(await store.mark(CHAT, OWNER, { pinned: true })).toMatchObject({ pinned: true });
      expect(await store.remove(CHAT, OWNER)).toBe(true);
      expect(reads()).toBe(0);
    });

    it('is the account its first line names, and no other', async () => {
      await saved(open(), [hello]);
      await saved(open(), [hello], OTHER_CHAT, null);
      const store = open();
      expect([await store.sees(CHAT, OWNER), await store.sees(CHAT, 'user-2'), await store.sees(CHAT, null)]).toEqual([true, false, false]);
      expect([await store.sees(OTHER_CHAT, null), await store.sees(OTHER_CHAT, OWNER)]).toEqual([true, false]);
    });

    it.each([
      ['damaged', ([first, ...rest]: string[]) => [`${first.slice(0, 10)}AAAA${first.slice(14)}`, ...rest]],
      ['missing', ([, ...rest]: string[]) => rest],
      ['cut short', ([first]: string[]) => [first.slice(0, -20)]],
      ['not the first any more', ([first, ...rest]: string[]) => [...rest.slice(0, -1), first, '']],
      ['from another chat', (lines: string[], other: string[]) => [other[0], ...lines.slice(1)]],
      ['empty, as is the file', () => []],
    ])('is nobody when its first line is %s: nothing marks or deletes the chat', async (_what, change) => {
      await saved(open(), [hello, reply]);
      await saved(open(), [hello], OTHER_CHAT);
      const linesOf = (chatId: string) => fs.readFileSync(chatFile(chatId), 'utf8').split('\n');
      fs.writeFileSync(chatFile(), change(linesOf(CHAT), linesOf(OTHER_CHAT)).join('\n'));
      const before = fs.readFileSync(chatFile());
      const store = open();
      expect(await store.sees(CHAT, OWNER)).toBe(false);
      expect(await store.mark(CHAT, OWNER, { pinned: true })).toBeNull();
      expect(await store.remove(CHAT, OWNER)).toBe(false);
      expect(fs.readFileSync(chatFile())).toEqual(before);
    });

    it('is nobody for a chat that is not there, was deleted, or has an id it refuses', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.sees(OTHER_CHAT, OWNER)).toBe(false);
      expect(await store.sees(`../saved/${CHAT}`, OWNER)).toBe(false);
      await store.remove(CHAT, OWNER);
      expect(await store.sees(CHAT, OWNER)).toBe(false);
    });

    it('is told for a chat kept only in memory, and for none whose key does not open', async () => {
      await saved(open(), [hello]);
      usable = false;
      const store = open();
      await saved(store, [hello], OTHER_CHAT);
      expect([await store.sees(OTHER_CHAT, OWNER), await store.sees(OTHER_CHAT, 'user-2'), await store.sees(CHAT, OWNER)]).toEqual([true, false, false]);
    });
  });

  it('re-seals its key when the OS store moved to a new key', async () => {
    await saved(open(), [hello]);
    secureStore.rotate();
    expect((await open().read(CHAT, OWNER))?.events).toEqual([hello]);
    expect(fs.readFileSync(path.join(dir, KEY_FILE), 'latin1')).toMatch(/^k2:/);
  });

  it('refuses a chat id that is not one the chat host makes', async () => {
    const store = open();
    await saved(store, [hello]);
    expect(await store.read(`../saved/${CHAT}`, OWNER)).toBeNull();
    expect(await store.read(CHAT.toUpperCase(), OWNER)).toBeNull();
    expect(await store.remove(`../saved/${CHAT}`, OWNER)).toBe(false);
    expect(fs.existsSync(chatFile())).toBe(true);
  });

  describe('accounts', () => {
    it('shows a chat only to the account that started it', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.read(CHAT, 'user-2')).toBeNull();
      expect(await store.read(CHAT, null)).toBeNull();
      expect((await store.list('user-2')).chats).toEqual([]);
      expect((await store.list(null)).chats).toEqual([]);
    });

    it('keeps local-mode chats for local mode', async () => {
      const store = open();
      await saved(store, [hello], CHAT, null);
      expect((await store.read(CHAT, null))?.events).toEqual([hello]);
      expect(await store.read(CHAT, OWNER)).toBeNull();
    });

    it('lets only the owner delete a chat', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.remove(CHAT, 'user-2')).toBe(false);
      expect(fs.existsSync(chatFile())).toBe(true);
      expect(await store.remove(CHAT, OWNER)).toBe(true);
      expect(fs.existsSync(chatFile())).toBe(false);
      expect(await store.read(CHAT, OWNER)).toBeNull();
      expect(await store.remove(CHAT, OWNER)).toBe(false);
    });
  });

  describe('the list', () => {
    it('lists chats newest first, named by their first message', async () => {
      const store = open();
      await saved(store, [{ type: 'notice', text: 'Version note' }, hello, { type: 'user_message', text: 'Second' }]);
      await saved(store, [{ type: 'user_message', text: `  ${'x'.repeat(100)}\nmore` }], OTHER_CHAT);
      fs.utimesSync(chatFile(), new Date(START), new Date(START + 2000));
      fs.utimesSync(chatFile(OTHER_CHAT), new Date(START), new Date(START + 1000));
      const { chats, damaged } = await open().list(OWNER);
      expect(damaged).toBe(0);
      expect(chats.map((c) => [c.header.chatId, c.title, c.updatedAt])).toEqual([
        [CHAT, 'Restart the web server on prod-web-1', START + 2000],
        [OTHER_CHAT, `${'x'.repeat(80)}…`, START + 1000],
      ]);
    });

    it('reads again only the chat files that changed since the last list', async () => {
      const store = open();
      await saved(store, [hello]);
      await saved(store, [reply], OTHER_CHAT);
      await store.list(OWNER);
      const opened = vi.spyOn(fs, 'openSync');
      await store.list(OWNER);
      expect(opened).not.toHaveBeenCalled();
      clock += 1;
      await store.append(OTHER_CHAT, { type: 'user_message', text: 'Later' });
      opened.mockClear();
      expect((await store.list(OWNER)).chats.map((c) => c.title).sort()).toEqual(['Later', 'Restart the web server on prod-web-1']);
      expect(opened.mock.calls.map(([file]) => path.basename(String(file)))).toEqual([`${OTHER_CHAT}.chat`]);
    });

    it('reads a chat again when it grew, even if the clock left its change time as it was', async () => {
      const store = open();
      await saved(store, [reply]);
      const fixed = new Date(START);
      fs.utimesSync(chatFile(), fixed, fixed);
      await store.list(OWNER);
      await store.append(CHAT, hello);
      fs.utimesSync(chatFile(), fixed, fixed);
      expect((await store.list(OWNER)).chats[0].title).toBe('Restart the web server on prod-web-1');
    });

    it('names a chat with no message yet by nothing', async () => {
      const store = open();
      await saved(store, [{ type: 'notice', text: 'Version note' }]);
      expect((await store.list(OWNER)).chats.map((c) => c.title)).toEqual([null]);
    });

    it('drops the closing punctuation of the first message from the title, and keeps the rest', async () => {
      const store = open();
      await saved(store, [{ type: 'user_message', text: 'Look at web-01, and tell me what it runs.\nThen stop.' }]);
      expect((await store.list(OWNER)).chats.map((c) => c.title)).toEqual(['Look at web-01, and tell me what it runs']);
    });

    it('keeps a first message that is only punctuation as it is', async () => {
      const store = open();
      await saved(store, [{ type: 'user_message', text: '?' }]);
      expect((await store.list(OWNER)).chats.map((c) => c.title)).toEqual(['?']);
    });

    it('keeps a first message of exactly the title length whole', async () => {
      const store = open();
      await saved(store, [{ type: 'user_message', text: 'y'.repeat(80) }]);
      expect((await store.list(OWNER)).chats.map((c) => c.title)).toEqual(['y'.repeat(80)]);
    });

    it('says which chats were working when their record ends with a conversation to continue on, a long one read from its end', async () => {
      const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
      const long = Array.from({ length: 60 }, (_, i): ChatEvent => ({ type: 'text_delta', text: `${i} ${'z'.repeat(3000)}` }));
      const named: ChatEvent = { type: 'conversation', id: 'session-1', model: null };
      const store = open();
      await saved(store, [named, hello, reply], ids[0]);
      await saved(store, [named, hello, reply, done], ids[1]);
      await saved(store, [named, hello, ...long, done, { type: 'notice', text: 'note' }], ids[2]);
      await saved(store, [named, hello, done, { type: 'user_message', text: 'again' }, ...long], ids[3]);
      await saved(store, [hello, reply], CHAT);
      expect(fs.statSync(chatFile(ids[2])).size).toBeGreaterThan(2 * 64 * 1024);
      const { chats } = await open().list(OWNER);
      expect(Object.fromEntries(chats.map((c) => [c.header.chatId, [c.working, c.title]]))).toEqual({
        [ids[0]]: [true, hello.type === 'user_message' && hello.text],
        [ids[1]]: [false, hello.type === 'user_message' && hello.text],
        [ids[2]]: [false, hello.type === 'user_message' && hello.text],
        [ids[3]]: [true, hello.type === 'user_message' && hello.text],
        [CHAT]: [false, hello.type === 'user_message' && hello.text],
      });
    });

    it('says which chats ended their last reply in an error, a long one read from its end, and one kept in memory', async () => {
      const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
      const failed: ChatEvent = { type: 'turn_ended', outcome: 'error', message: 'Claude Code is not signed in.' };
      const long = Array.from({ length: 60 }, (_, i): ChatEvent => ({ type: 'text_delta', text: `${i} ${'z'.repeat(3000)}` }));
      const store = open();
      await saved(store, [hello, reply, failed], ids[0]);
      await saved(store, [hello, failed, { type: 'user_message', text: 'again' }, ...long, done], ids[1]);
      await saved(store, [hello, reply, done], CHAT);
      const { chats } = await open().list(OWNER);
      expect(Object.fromEntries(chats.map((c) => [c.header.chatId, c.failed]))).toEqual({ [ids[0]]: true, [ids[1]]: false, [CHAT]: false });
      usable = false;
      const memory = open();
      await saved(memory, [hello, reply, failed], OTHER_CHAT);
      expect((await memory.list(OWNER)).chats.find((c) => c.header.chatId === OTHER_CHAT)?.failed).toBe(true);
    });

    it('never lists a chat kept only in memory as working: it did not survive a restart', async () => {
      usable = false;
      const store = open();
      await saved(store, [{ type: 'conversation', id: 'session-1', model: null }, hello, reply]);
      expect((await store.list(OWNER)).chats.map((c) => c.working)).toEqual([false]);
    });

    it('names the scheduled chat a run belongs to, on disk and in memory', async () => {
      const run: ChatEvent = { type: 'scheduled_run', schedule_id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11', due: START };
      await saved(open(), [run, hello, reply]);
      await saved(open(), [hello, reply], OTHER_CHAT);
      const listed = (await open().list(OWNER)).chats.map((c) => [c.header.chatId, c.scheduleId]);
      expect(Object.fromEntries(listed)).toEqual({ [CHAT]: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11', [OTHER_CHAT]: null });
      usable = false;
      const memory = open();
      await saved(memory, [run, hello]);
      expect((await memory.list(OWNER)).chats.map((c) => c.scheduleId)).toEqual(['f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11']);
    });
  });

  describe('late runs', () => {
    it('says whether a run started late, on disk and in memory', async () => {
      const late: ChatEvent = { type: 'scheduled_run', schedule_id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11', due: START, late: true };
      await saved(open(), [late, hello, reply]);
      await saved(open(), [hello, reply], OTHER_CHAT);
      const listed = (await open().list(OWNER)).chats.map((c) => [c.header.chatId, c.ranLate]);
      expect(Object.fromEntries(listed)).toEqual({ [CHAT]: true, [OTHER_CHAT]: false });
      usable = false;
      const memory = open();
      await saved(memory, [late, hello]);
      expect((await memory.list(OWNER)).chats.map((c) => c.ranLate)).toEqual([true]);
    });
  });

  describe('pin, archive and name', () => {
    const marksFile = (chatId = CHAT) => path.join(dir, `${chatId}.marks`);
    const summary = async (store: ReturnType<typeof open>, viewer: string | null = OWNER) => (await store.list(viewer)).chats.map((c) => [c.title, c.marks]);

    it('starts every chat unpinned, not archived and named by its first message', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await summary(store)).toEqual([['Restart the web server on prod-web-1', { pinned: false, archived: false, name: null }]]);
      expect(fs.existsSync(marksFile())).toBe(false);
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('keeps a pin, an archive and a new name across a restart, encrypted beside the chat', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.mark(CHAT, OWNER, { pinned: true })).toEqual({ pinned: true, archived: false, name: null });
      expect(await store.mark(CHAT, OWNER, { archived: true, name: 'Web server restart' })).toEqual({ pinned: true, archived: true, name: 'Web server restart' });
      expect(await summary(open())).toEqual([['Web server restart', { pinned: true, archived: true, name: 'Web server restart' }]]);
      const onDisk = fs.readFileSync(marksFile(), 'utf8');
      expect(onDisk).not.toMatch(/Web server|pinned|archived/);
      expect(fs.statSync(marksFile()).mode & 0o777).toBe(0o600);
    });

    it('does not move the chat in time: marking is not activity', async () => {
      const store = open();
      await saved(store, [hello]);
      const before = (await store.list(OWNER)).chats[0].updatedAt;
      clock += 60_000;
      await store.mark(CHAT, OWNER, { pinned: true });
      expect((await store.list(OWNER)).chats[0].updatedAt).toBe(before);
    });

    it("lets only the chat's owner mark it", async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.mark(CHAT, 'user-2', { pinned: true })).toBeNull();
      expect(await store.mark(CHAT, null, { name: 'Taken' })).toBeNull();
      expect(await store.mark(OTHER_CHAT, OWNER, { pinned: true })).toBeNull();
      expect(await store.mark(`../${CHAT}`, OWNER, { pinned: true })).toBeNull();
      expect(await summary(store)).toEqual([['Restart the web server on prod-web-1', { pinned: false, archived: false, name: null }]]);
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.marks'))).toEqual([]);
    });

    it('goes back to the first message when the name is cleared', async () => {
      const store = open();
      await saved(store, [hello]);
      await store.mark(CHAT, OWNER, { name: 'Renamed' });
      await store.mark(CHAT, OWNER, { name: null });
      expect((await store.list(OWNER)).chats[0].title).toBe('Restart the web server on prod-web-1');
    });

    it('lists a chat by the name made from its first message, across a restart, and says it was made', async () => {
      const store = open();
      await saved(store, [hello]);
      expect(await store.nameAutomatically(CHAT, 'Restart prod web server')).toBe(true);
      expect((await open().list(OWNER)).chats.map((c) => [c.title, c.autoTitled, c.marks])).toEqual([
        ['Restart prod web server', true, { pinned: false, archived: false, name: null }],
      ]);
      expect(fs.readFileSync(marksFile(), 'utf8')).not.toContain('Restart prod');
    });

    it('names a chat once: a second name is dropped', async () => {
      const store = open();
      await saved(store, [hello]);
      await store.nameAutomatically(CHAT, 'First name');
      expect(await open().nameAutomatically(CHAT, 'Second name')).toBe(false);
      expect((await open().list(OWNER)).chats[0].title).toBe('First name');
    });

    it('drops a made name when the user named the chat first', async () => {
      const store = open();
      await saved(store, [hello]);
      await store.mark(CHAT, OWNER, { name: 'Mine' });
      expect(await store.nameAutomatically(CHAT, 'Made name')).toBe(false);
      await store.mark(CHAT, OWNER, { name: null });
      expect((await store.list(OWNER)).chats.map((c) => [c.title, c.autoTitled])).toEqual([['Restart the web server on prod-web-1', false]]);
    });

    it("puts the user's own name above a made one, and goes back to the made one when it is cleared", async () => {
      const store = open();
      await saved(store, [hello]);
      await store.nameAutomatically(CHAT, 'Made name');
      expect(await store.mark(CHAT, OWNER, { name: 'Mine' })).toEqual({ pinned: false, archived: false, name: 'Mine' });
      expect((await store.list(OWNER)).chats.map((c) => [c.title, c.autoTitled])).toEqual([['Mine', false]]);
      await store.mark(CHAT, OWNER, { name: null });
      expect((await open().list(OWNER)).chats.map((c) => [c.title, c.autoTitled])).toEqual([['Made name', true]]);
    });

    it('names no chat it does not hold', async () => {
      const store = open();
      expect(await store.nameAutomatically(CHAT, 'Nobody')).toBe(false);
      expect(await store.nameAutomatically(`../${CHAT}`, 'Nobody')).toBe(false);
      expect(fs.existsSync(marksFile())).toBe(false);
    });

    it('tells the title a chat has now, at once, as it changes: first message, made name, own name', async () => {
      const store = open();
      expect(store.titleNow(CHAT)).toBeNull();
      store.begin(header());
      const first = store.append(CHAT, hello);
      expect(store.titleNow(CHAT)).toBe('Restart the web server on prod-web-1');
      await first;
      await store.append(CHAT, { type: 'user_message', text: 'And the database?' });
      expect(store.titleNow(CHAT)).toBe('Restart the web server on prod-web-1');
      await store.nameAutomatically(CHAT, 'Made name');
      expect(store.titleNow(CHAT)).toBe('Made name');
      await store.mark(CHAT, OWNER, { name: 'Mine' });
      expect(store.titleNow(CHAT)).toBe('Mine');
      await store.mark(CHAT, OWNER, { name: null });
      expect(store.titleNow(CHAT)).toBe('Made name');
    });

    it('knows a saved chat’s title after a restart once it was listed or read, and forgets a deleted one', async () => {
      const store = open();
      await saved(store, [hello]);
      await store.nameAutomatically(CHAT, 'Made name');
      await saved(store, [reply, { type: 'user_message', text: 'Second chat.' }], OTHER_CHAT);
      const listed = open();
      expect(listed.titleNow(CHAT)).toBeNull();
      await listed.list(OWNER);
      expect([listed.titleNow(CHAT), listed.titleNow(OTHER_CHAT)]).toEqual(['Made name', 'Second chat']);
      const read = open();
      await read.read(CHAT, OWNER);
      expect(read.titleNow(CHAT)).toBe('Made name');
      await read.remove(CHAT, OWNER);
      expect(read.titleNow(CHAT)).toBeNull();
    });

    it('reads damaged or swapped marks as none', async () => {
      const store = open();
      await saved(store, [hello]);
      await saved(store, [reply], OTHER_CHAT);
      await store.mark(OTHER_CHAT, OWNER, { pinned: true });
      fs.copyFileSync(marksFile(OTHER_CHAT), marksFile());
      fs.writeFileSync(marksFile(OTHER_CHAT), 'not sealed\n');
      expect((await open().list(OWNER)).chats.map((c) => c.marks.pinned)).toEqual([false, false]);
    });

    it('deletes the marks with the chat', async () => {
      const store = open();
      await saved(store, [hello]);
      await store.mark(CHAT, OWNER, { pinned: true });
      expect(await store.remove(CHAT, OWNER)).toBe(true);
      expect(fs.existsSync(marksFile())).toBe(false);
      await saved(store, [hello]);
      expect((await store.list(OWNER)).chats[0].marks.pinned).toBe(false);
    });

    it('keeps the marks in memory, and says so, when they cannot be written', async () => {
      const store = open();
      await saved(store, [hello]);
      fs.mkdirSync(marksFile());
      expect(await store.mark(CHAT, OWNER, { pinned: true })).toEqual({ pinned: true, archived: false, name: null });
      expect((await store.list(OWNER)).chats[0].marks.pinned).toBe(true);
      expect(console.warn).toHaveBeenCalledWith('[chats] how a chat is marked could not be read; it is listed unmarked', { name: 'Error' });
      expect(console.warn).toHaveBeenCalledWith('[chats] could not save how a chat is marked; it is kept until the app quits', { name: 'Error' });
      expect((await open().list(OWNER)).chats[0].marks.pinned).toBe(false);
    });

    it('writes no marks file for a chat kept only in memory after its first write failed', async () => {
      const store = open();
      await saved(store, [hello]);
      fs.chmodSync(dir, 0o500);
      await saved(store, [reply], OTHER_CHAT);
      fs.chmodSync(dir, 0o700);
      expect(await store.mark(OTHER_CHAT, OWNER, { pinned: true })).toEqual({ pinned: true, archived: false, name: null });
      expect(fs.existsSync(marksFile(OTHER_CHAT))).toBe(false);
    });

    it('saves the marks of chats kept in memory when it starts over', async () => {
      await saved(open(), [hello]);
      secureStore.decryptFails = true;
      const store = open();
      await saved(store, [reply], OTHER_CHAT);
      await store.mark(OTHER_CHAT, OWNER, { pinned: true, name: 'Kept' });
      secureStore.decryptFails = false;
      await store.startOver();
      expect((await open().list(OWNER)).chats.map((c) => [c.title, c.marks.pinned])).toEqual([['Kept', true]]);
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.marks'))).toEqual([`${OTHER_CHAT}.marks`]);
    });

    it('keeps marks in memory while chats cannot be saved', async () => {
      usable = false;
      const store = open();
      await saved(store, [hello]);
      expect(await store.mark(CHAT, OWNER, { archived: true })).toEqual({ pinned: false, archived: true, name: null });
      expect((await store.list(OWNER)).chats[0].marks.archived).toBe(true);
      expect(fs.existsSync(dir)).toBe(false);
    });
  });

  describe('when the OS secure store cannot be used', () => {
    it('keeps chats in memory until the app quits and writes nothing', async () => {
      usable = false;
      const store = open();
      await saved(store, [hello, reply]);
      expect(await store.status()).toBe('not_saved');
      expect(fs.existsSync(dir)).toBe(false);
      expect(await store.read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply], skipped: 0 });
      const begun = header();
      clock += 5;
      await store.append(CHAT, done);
      expect(await store.list(OWNER)).toEqual({
        chats: [{ header: begun, title: 'Restart the web server on prod-web-1', autoTitled: false, updatedAt: START + 5, marks: { pinned: false, archived: false, name: null }, working: false, failed: false, scheduleId: null, ranLate: false }],
        damaged: 0,
      });
      expect(await store.list('user-2')).toEqual({ chats: [], damaged: 0 });
    });

    it('deletes a chat kept in memory', async () => {
      usable = false;
      const store = open();
      await saved(store, [hello]);
      expect(await store.remove(CHAT, OWNER)).toBe(true);
      expect(await store.read(CHAT, OWNER)).toBeNull();
      expect((await store.list(OWNER)).chats).toEqual([]);
    });

    it('keeps chats in memory when the OS store cannot even be asked', async () => {
      const store = createSavedChats({ ...deps(), storeUsable: async () => { throw new Error('keyring gone'); } });
      await saved(store, [hello]);
      expect(await store.status()).toBe('not_saved');
      expect((await store.read(CHAT, OWNER))?.events).toEqual([hello]);
      expect(console.warn).toHaveBeenCalledWith('[chats] saved chats could not be opened; chats are kept until the app quits', { name: 'Error' });
    });

    it('treats a secure store that says it is not available the same way', async () => {
      secureStore.available = false;
      const store = open();
      await saved(store, [hello]);
      expect(await store.status()).toBe('not_saved');
      expect(fs.existsSync(dir)).toBe(false);
      expect(secureStore.seals).toBe(0);
    });

    it('keeps the events of a write that failed in memory, after what was saved before, and writes them ahead of the next one', async () => {
      const store = open();
      await saved(store, [hello]);
      fs.chmodSync(chatFile(), 0o400);
      await store.append(CHAT, reply);
      expect(await store.status()).toBe('saved');
      expect((await store.read(CHAT, OWNER))?.events).toEqual([hello, reply]);
      expect((await store.list(OWNER)).chats.map((c) => c.updatedAt)).toEqual([fs.statSync(chatFile()).mtimeMs]);
      expect(console.warn).toHaveBeenCalledWith('[chats] could not save a chat; its events are written with the next one saved', { name: 'Error' });

      fs.chmodSync(chatFile(), 0o600);
      await store.append(CHAT, done);
      expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply, done], skipped: 0 });
    });

    it("goes on saving every other chat while one chat's file cannot be written, and writes what waited with the next chat saved", async () => {
      const store = open();
      await saved(store, [hello]);
      fs.chmodSync(chatFile(), 0o400);
      await store.append(CHAT, reply);
      await saved(store, [hello], OTHER_CHAT);
      expect(await open().read(OTHER_CHAT, OWNER)).toEqual({ header: header(OTHER_CHAT), events: [hello], skipped: 0 });

      fs.chmodSync(chatFile(), 0o600);
      await store.append(OTHER_CHAT, reply);
      expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply], skipped: 0 });
      expect(await open().read(OTHER_CHAT, OWNER)).toEqual({ header: header(OTHER_CHAT), events: [hello, reply], skipped: 0 });
    });

    it('starts the next write on a line of its own after a write cut a line short', async () => {
      const store = open();
      await saved(store, [hello]);
      const write = fs.appendFileSync;
      const cut = vi.spyOn(fs, 'appendFileSync').mockImplementationOnce((file, data, options) => {
        write(file, String(data).slice(0, 20), options as fs.WriteFileOptions);
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      });
      await store.append(CHAT, reply);
      cut.mockRestore();
      await store.append(CHAT, done);
      expect(await open().read(CHAT, OWNER)).toEqual({ header: header(), events: [hello, reply, done], skipped: 1 });
    });

    it('does not list a saved chat as working once it ran in this run of the app and kept its events in memory', async () => {
      const store = open();
      await saved(store, [{ type: 'conversation', id: 'session-1', model: null }, hello, reply]);
      expect((await open().list(OWNER)).chats.map((c) => c.working)).toEqual([true]);
      fs.chmodSync(chatFile(), 0o400);
      await store.append(CHAT, reply);
      expect((await store.list(OWNER)).chats.map((c) => c.working)).toEqual([false]);
    });
  });

  describe('when the saved chats key cannot be opened', () => {
    it('keeps the saved chats as they are and new chats in memory', async () => {
      await saved(open(), [hello]);
      const before = fs.readFileSync(chatFile());
      secureStore.decryptFails = true;
      const store = open();
      expect(await store.status()).toBe('unreadable');
      expect(await store.read(CHAT, OWNER)).toBeNull();
      await saved(store, [reply], OTHER_CHAT);
      expect((await store.read(OTHER_CHAT, OWNER))?.events).toEqual([reply]);
      expect(await store.list(OWNER)).toMatchObject({ chats: [{ header: header(OTHER_CHAT) }], damaged: 0 });
      expect(fs.readFileSync(chatFile())).toEqual(before);
      expect(fs.existsSync(chatFile(OTHER_CHAT))).toBe(false);
      expect(console.warn).toHaveBeenCalledWith('[chats] the saved chats key could not be opened; the chats are kept', { name: 'Error' });
    });

    it('treats saved chats none of which opens under the key as unreadable, and keeps them', async () => {
      await saved(open(), [hello]);
      const before = fs.readFileSync(chatFile());
      // A key that opens, but not the one the chats were sealed with (a restored or swapped key file).
      const ownDir = dir;
      dir = path.join(path.dirname(ownDir), 'another-install');
      await saved(open(), [reply], OTHER_CHAT);
      const otherKey = fs.readFileSync(path.join(dir, KEY_FILE));
      dir = ownDir;
      fs.writeFileSync(path.join(dir, KEY_FILE), otherKey);

      const store = open();
      expect(await store.status()).toBe('unreadable');
      await saved(store, [done], OTHER_CHAT);
      expect(fs.existsSync(chatFile(OTHER_CHAT))).toBe(false);
      expect(fs.readFileSync(chatFile())).toEqual(before);
      expect(console.warn).toHaveBeenCalledWith('[chats] no saved chat opens under the saved chats key; the chats are kept');
    });

    it('opens saved chats when one chat opens, though another was cut short or sealed elsewhere', async () => {
      await saved(open(), [hello]);
      fs.writeFileSync(chatFile(OTHER_CHAT), 'garbage\n');
      const store = open();
      expect(await store.status()).toBe('saved');
      expect((await store.read(CHAT, OWNER))?.events).toEqual([hello]);
    });

    it('treats saved chats whose key file is gone as unreadable', async () => {
      await saved(open(), [hello]);
      fs.rmSync(path.join(dir, KEY_FILE));
      expect(await open().status()).toBe('unreadable');
      expect(fs.existsSync(chatFile())).toBe(true);
    });

    it('starts over on request: removes what no key opens and saves the chats in memory under a new key', async () => {
      await saved(open(), [hello]);
      secureStore.decryptFails = true;
      const store = open();
      await saved(store, [hello, reply], OTHER_CHAT);
      secureStore.decryptFails = false;
      await store.startOver();
      expect(await store.status()).toBe('saved');
      expect(fs.existsSync(chatFile())).toBe(false);
      await store.append(OTHER_CHAT, done);
      expect(await store.read(OTHER_CHAT, OWNER)).toEqual({ header: header(OTHER_CHAT), events: [hello, reply, done], skipped: 0 });
      expect(await open().read(OTHER_CHAT, OWNER)).toEqual({ header: header(OTHER_CHAT), events: [hello, reply, done], skipped: 0 });      expect(console.warn).not.toHaveBeenCalledWith('[chats] could not save how a chat is marked; it is kept until the app quits', expect.anything());
    });

    it('starts over when the key file is gone, marks and all', async () => {
      const first = open();
      await saved(first, [hello]);
      await first.mark(CHAT, OWNER, { pinned: true });
      fs.rmSync(path.join(dir, KEY_FILE));
      const store = open();
      await store.startOver();
      expect(await store.status()).toBe('saved');
      expect(fs.readdirSync(dir)).toEqual([]);
    });

    it('keeps the chats in memory when starting over cannot save them', async () => {
      await saved(open(), [hello]);
      secureStore.decryptFails = true;
      const store = open();
      await saved(store, [reply], OTHER_CHAT);
      secureStore.decryptFails = false;
      secureStore.encryptFails = true;
      await store.startOver();
      expect(await store.status()).toBe('not_saved');
      expect((await store.read(OTHER_CHAT, OWNER))?.events).toEqual([reply]);
      expect(console.warn).toHaveBeenCalledWith('[chats] could not make the saved chats key; chats are kept until the app quits', { name: 'Error' });
    });

    it('does not start over while the saved chats can be read', async () => {
      await saved(open(), [hello]);
      const store = open();
      await store.startOver();
      expect((await store.read(CHAT, OWNER))?.events).toEqual([hello]);
    });
  });
});
