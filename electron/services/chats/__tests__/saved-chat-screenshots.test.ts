// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSavedChats, type SavedChatsDeps } from '../saved-chats.js';
import type { ChatEvent, ChatImage } from '../chat-events.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const START = Date.UTC(2026, 11, 3);
const DAY = 24 * 60 * 60 * 1000;
const OWNER = 'user-1';
const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OTHER_CHAT = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
/** Base64 that spells a password, so a test can tell whether the picture's bytes sit on disk in the clear. */
const SHOT_DATA = Buffer.concat([Buffer.from('PNG pixels of the login screen: hunter2-correct-horse'), Buffer.alloc(30_000, 7)]).toString('base64');

const ask: ChatEvent = { type: 'user_message', text: 'Show me the login screen on prod-rdp-1' };
const call: ChatEvent = { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__rdp_screenshot', input: {} };
const picture: ChatImage = { kind: 'image', mediaType: 'image/png', data: SHOT_DATA };
const shot = (images: ChatImage[] = [picture], id = 'toolu_1'): ChatEvent => ({ type: 'tool_result', id, output: '{"width":1024}', isError: false, images });
const answer: ChatEvent = { type: 'text_delta', text: 'The login screen is up.' };

let dir: string;
let clock: number;
let secureStore: FakeSecureStore;

function deps(): SavedChatsDeps {
  return { secureStore, storeUsable: async () => true, dir: () => dir, now: () => clock };
}

const open = () => createSavedChats(deps());
const header = (chatId = CHAT, ownerId: string | null = OWNER) => ({ chatId, provider: 'claude' as const, ownerId, createdAt: START });
const shotFiles = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.shot')).sort() : []);

async function saved(store: ReturnType<typeof open>, events: ChatEvent[], chatId = CHAT, ownerId: string | null = OWNER) {
  store.begin(header(chatId, ownerId));
  for (const event of events) await store.append(chatId, event);
}

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-shots-')), 'saved');
  clock = START;
  secureStore = fakeSecureStore();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  if (fs.existsSync(dir)) fs.chmodSync(dir, 0o700);
  vi.restoreAllMocks();
});

describe('screenshots in saved chats', () => {
  it('keeps a screenshot across a restart, encrypted in a file of its own beside the chat', async () => {
    await saved(open(), [ask, call, shot(), answer]);
    const files = shotFiles();
    expect(files).toHaveLength(1);
    expect(files[0].startsWith(`${CHAT}.`)).toBe(true);
    const chatOnDisk = fs.readFileSync(path.join(dir, `${CHAT}.chat`), 'utf8');
    const shotOnDisk = fs.readFileSync(path.join(dir, files[0]), 'utf8');
    for (const text of [chatOnDisk, shotOnDisk]) {
      expect(text).not.toContain(SHOT_DATA);
      expect(text).not.toContain('image/png');
    }
    expect(chatOnDisk.length).toBeLessThan(5_000);
    expect(shotOnDisk.length).toBeGreaterThan(SHOT_DATA.length);
    expect(fs.statSync(path.join(dir, files[0])).mode & 0o777).toBe(0o600);
    expect((await open().read(CHAT, OWNER))?.events).toEqual([ask, call, shot(), answer]);
  });

  it('drops screenshots 30 days old and keeps newer ones and all of the chat text', async () => {
    const store = open();
    store.begin(header());
    await store.append(CHAT, ask);
    await store.append(CHAT, shot([picture], 'toolu_old'));
    clock += 2 * DAY;
    await store.append(CHAT, shot([picture], 'toolu_new'));
    await store.append(CHAT, answer);

    clock = START + 30 * DAY - 1;
    expect((await open().read(CHAT, OWNER))?.events).toEqual([ask, shot([picture], 'toolu_old'), shot([picture], 'toolu_new'), answer]);

    clock = START + 30 * DAY;
    const later = open();
    expect(await later.status()).toBe('saved');
    expect(shotFiles()).toHaveLength(1);
    expect((await later.read(CHAT, OWNER))?.events).toEqual([
      ask,
      shot([{ kind: 'removed', reason: 'expired' }], 'toolu_old'),
      shot([picture], 'toolu_new'),
      answer,
    ]);
  });

  it('drops screenshots that turn 30 days old while the app keeps running', async () => {
    const store = open();
    await saved(store, [ask, shot()]);
    clock += 30 * DAY;
    expect((await store.read(CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'expired' }])]);
    expect(shotFiles()).toEqual([]);
    clock += 2 * DAY;
    await saved(store, [shot()], OTHER_CHAT);
    expect((await store.list(OWNER)).chats).toHaveLength(2);
    expect(shotFiles()).toHaveLength(1);
  });

  it('drops old screenshots when the chats are listed, with no chat opened', async () => {
    await saved(open(), [ask, shot()]);
    const store = open();
    expect(await store.status()).toBe('saved');
    clock += 30 * DAY;
    await store.list(OWNER);
    expect(shotFiles()).toEqual([]);
  });

  it('reads a chat\'s text alone without opening its screenshots', async () => {
    const store = open();
    await saved(store, [ask, shot(), answer]);
    const readFile = vi.spyOn(fs, 'readFileSync');
    const { images: _, ...withoutImages } = shot() as Extract<ChatEvent, { type: 'tool_result' }>;
    expect((await open().read(CHAT, OWNER, { pictures: false }))?.events).toEqual([ask, withoutImages, answer]);
    expect(readFile.mock.calls.some(([file]) => String(file).endsWith('.shot'))).toBe(false);
    fs.chmodSync(dir, 0o500);
    await store.append(CHAT, shot());
    expect((await store.read(CHAT, OWNER, { pictures: false }))?.events).toEqual([ask, withoutImages, answer, withoutImages]);
    expect((await store.read(CHAT, OWNER))?.events).toEqual([ask, shot(), answer, shot()]);
  });

  it('names a screenshot that is 30 days old, or whose file is gone, as removed', async () => {
    const store = open();
    store.begin(header());
    await store.append(CHAT, shot([picture], 'toolu_old'));
    clock += 2 * DAY;
    await store.append(CHAT, shot([picture], 'toolu_lost'));
    clock += 1;
    await store.append(CHAT, shot([picture], 'toolu_new'));
    fs.rmSync(path.join(dir, shotFiles()[1]));
    // Less than an hour after the last look for old screenshots, so this read finds the old one itself.
    clock = START + 30 * DAY - 1;
    await store.list(OWNER);
    clock = START + 30 * DAY;
    const named = (await store.readNamed(CHAT, OWNER))?.events.flatMap((e) => (e.type === 'tool_result' ? (e.images ?? []) : []));
    expect(named).toEqual([{ kind: 'removed', reason: 'expired' }, { kind: 'removed', reason: 'gone' }, { kind: 'image', mediaType: 'image/png' }]);
    expect(shotFiles()).toHaveLength(1);
    expect(await store.picture(CHAT, OWNER, 0, 0)).toEqual({ picture: { kind: 'removed', reason: 'expired' } });
    expect(await store.picture(CHAT, OWNER, 1, 0)).toEqual({ picture: { kind: 'removed', reason: 'gone' } });
    expect(await store.picture(CHAT, OWNER, 2, 0)).toEqual({ picture });
  });

  it('says a damaged screenshot is gone when it is asked for', async () => {
    await saved(open(), [shot()]);
    fs.writeFileSync(path.join(dir, shotFiles()[0]), 'not a sealed picture');
    expect(await open().picture(CHAT, OWNER, 0, 0)).toEqual({ picture: { kind: 'removed', reason: 'gone' } });
  });

  it('names and gives a screenshot kept in memory', async () => {
    const store = open();
    await saved(store, [ask]);
    fs.chmodSync(dir, 0o500);
    await store.append(CHAT, shot());
    expect((await store.readNamed(CHAT, OWNER))?.events[1]).toMatchObject({ images: [{ kind: 'image', mediaType: 'image/png' }] });
    expect(await store.picture(CHAT, OWNER, 1, 0)).toEqual({ picture });
  });

  it('names and gives nothing of a chat of another account', async () => {
    const store = open();
    await saved(store, [shot()], CHAT, 'user-2');
    expect(await store.readNamed(CHAT, OWNER)).toBeNull();
    expect(await store.picture(CHAT, OWNER, 0, 0)).toBeNull();
  });

  it('deletes a chat with its screenshots and leaves other chats\' screenshots', async () => {
    const store = open();
    await saved(store, [ask, shot()]);
    await saved(store, [ask, shot()], OTHER_CHAT);
    expect(shotFiles()).toHaveLength(2);
    const readFile = vi.spyOn(fs, 'readFileSync');
    await store.mark(OTHER_CHAT, OWNER, { pinned: true });
    expect(await store.remove(CHAT, OWNER)).toBe(true);
    expect(readFile.mock.calls.some(([file]) => String(file).endsWith('.shot'))).toBe(false);
    expect(shotFiles().every((name) => name.startsWith(`${OTHER_CHAT}.`))).toBe(true);
    expect(shotFiles()).toHaveLength(1);
  });

  it('shows a screenshot whose file is missing, damaged or from another chat as gone, and the rest of the chat', async () => {
    await saved(open(), [ask, shot([picture, picture]), answer]);
    await saved(open(), [ask, shot()], OTHER_CHAT);
    const [mine1, mine2] = shotFiles().filter((n) => n.startsWith(CHAT));
    const [theirs] = shotFiles().filter((n) => n.startsWith(OTHER_CHAT));
    fs.copyFileSync(path.join(dir, theirs), path.join(dir, mine1));
    fs.writeFileSync(path.join(dir, mine2), 'not a sealed picture');
    expect((await open().read(CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'gone' }]), answer]);
    fs.rmSync(path.join(dir, theirs));
    expect((await open().read(OTHER_CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'gone' }])]);
  });

  it('keeps a picture that already shows as removed without a file', async () => {
    await saved(open(), [shot([{ kind: 'removed', reason: 'gone' }])]);
    expect(shotFiles()).toEqual([]);
    expect((await open().read(CHAT, OWNER))?.events).toEqual([shot([{ kind: 'removed', reason: 'gone' }])]);
  });

  it('keeps the screenshot in memory with the chat when it cannot be written, writes nothing half done, and saves it with the next write', async () => {
    const store = open();
    await saved(store, [ask]);
    fs.chmodSync(dir, 0o500);
    await store.append(CHAT, shot());
    expect(await store.status()).toBe('saved');
    expect((await store.read(CHAT, OWNER))?.events).toEqual([ask, shot()]);
    fs.chmodSync(dir, 0o700);
    expect(fs.readdirSync(dir).filter((n) => n !== 'chats.key' && !n.endsWith('.chat'))).toEqual([]);
    await store.append(CHAT, ask);
    expect((await open().read(CHAT, OWNER))?.events).toEqual([ask, shot(), ask]);
  });

  describe('when the saved chats key cannot be opened', () => {
    it('touches no saved screenshot, however old', async () => {
      await saved(open(), [ask, shot()]);
      const before = shotFiles();
      secureStore.decryptFails = true;
      clock += 31 * DAY;
      const store = open();
      expect(await store.status()).toBe('unreadable');
      await store.list(OWNER);
      await store.read(CHAT, OWNER);
      clock += 2 * 60 * 60 * 1000;
      await store.list(OWNER);
      await store.read(CHAT, OWNER);
      expect(shotFiles()).toEqual(before);
    });

    it('leaves saved screenshots as they are, keeps new ones in memory, and starting over removes the old ones', async () => {
      await saved(open(), [ask, shot()]);
      const before = shotFiles();
      secureStore.decryptFails = true;
      const store = open();
      expect(await store.status()).toBe('unreadable');
      await saved(store, [ask, shot()], OTHER_CHAT);
      expect(shotFiles()).toEqual(before);
      expect((await store.read(OTHER_CHAT, OWNER))?.events).toEqual([ask, shot()]);

      secureStore.decryptFails = false;
      await store.startOver();
      expect(shotFiles()).toHaveLength(1);
      expect(shotFiles()[0].startsWith(`${OTHER_CHAT}.`)).toBe(true);
      expect((await open().read(OTHER_CHAT, OWNER))?.events).toEqual([ask, shot()]);
    });
  });

  describe('Delete screenshots now', () => {
    it('removes every screenshot of the account\'s chats, on disk and in memory, and keeps the chats', async () => {
      const store = open();
      await saved(store, [ask, shot(), answer]);
      await saved(store, [shot()], OTHER_CHAT, 'user-2');
      expect(await store.screenshotCount(OWNER)).toBe(1);

      expect(await store.deleteScreenshots(OWNER)).toBe(1);
      expect(await store.screenshotCount(OWNER)).toBe(0);
      expect((await store.read(CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'gone' }]), answer]);
      expect(await store.screenshotCount('user-2')).toBe(1);
      expect((await open().read(CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'gone' }]), answer]);
    });

    it('removes the screenshots of chats kept in memory', async () => {
      const store = open();
      await saved(store, [ask]);
      fs.chmodSync(dir, 0o500);
      await store.append(CHAT, shot([picture, { kind: 'removed', reason: 'expired' }, null as unknown as ChatImage]));
      expect(await store.screenshotCount(OWNER)).toBe(1);
      expect(await store.deleteScreenshots(OWNER)).toBe(1);
      expect((await store.read(CHAT, OWNER))?.events).toEqual([ask, shot([{ kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'expired' }, null as unknown as ChatImage])]);
    });
  });
});
