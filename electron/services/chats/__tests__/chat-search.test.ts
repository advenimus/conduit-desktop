// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSavedChats, type SavedChats } from '../saved-chats.js';
import { createChatSearch, snippetOf } from '../chat-search.js';
import type { ChatEvent } from '../chat-events.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const OWNER = 'user-1';
const BACKUPS = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const PRINTER = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const OTHERS = '9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10';

let saved: SavedChats;
let clock: number;
let dir: string;

async function chat(chatId: string, events: ChatEvent[], ownerId: string | null = OWNER) {
  saved.begin({ chatId, provider: 'claude', ownerId, createdAt: clock });
  for (const event of events) {
    clock += 1;
    await saved.append(chatId, event);
  }
}

beforeEach(async () => {
  clock = 1000;
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-search-')), 'saved');
  saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => clock });
  await chat(BACKUPS, [
    { type: 'user_message', text: 'Check the nightly backups on nas-01' },
    { type: 'text_delta', text: 'All four backups finished. The ZFS pool is healthy.' },
    { type: 'tool_call', id: 't1', name: 'mcp__conduit__terminal_read_pane', input: { secret_hint: 'pool' } },
  ]);
  await chat(PRINTER, [{ type: 'user_message', text: 'Move the printer share to hd-files' }]);
  await chat(OTHERS, [{ type: 'user_message', text: 'Another account asks about backups' }], 'user-2');
});

describe('searching saved chats', () => {
  it('finds chats by words in their title or anywhere in what the user and the agent wrote, ignoring case', async () => {
    const search = createChatSearch(saved);
    expect(await search.search('nas-01', OWNER)).toEqual([BACKUPS]);
    expect(await search.search('zfs HEALTHY', OWNER)).toEqual([BACKUPS]);
    expect(await search.search('printer', OWNER)).toEqual([PRINTER]);
    expect(await search.search('backups printer', OWNER)).toEqual([]);
    expect(await search.search('terminal_read_pane', OWNER)).toEqual([]);
  });

  it('searches only what the user and the agent said, each message apart, never notices or tool calls', async () => {
    await chat(PRINTER, [
      { type: 'user_message', text: 'alpha' },
      { type: 'text_delta', text: 'beta' },
      { type: 'notice', text: 'Version note zulu' },
      { type: 'turn_ended', outcome: 'error', message: 'quebec failed' },
    ]);
    const search = createChatSearch(saved);
    expect(await search.search('alpha beta', OWNER)).toEqual([PRINTER]);
    expect(await search.search('alphabeta', OWNER)).toEqual([]);
    expect(await search.search('zulu', OWNER)).toEqual([]);
    expect(await search.search('quebec', OWNER)).toEqual([]);
  });

  it('says where a word matched when the chat\'s title does not hold it, and nothing when the title does', async () => {
    const search = createChatSearch(saved);
    expect(await search.hits('zfs', OWNER)).toEqual([{ chatId: BACKUPS, snippet: '…backups finished. The ZFS pool is healthy.' }]);
    expect(await search.hits('nas-01', OWNER)).toEqual([{ chatId: BACKUPS, snippet: null }]);
    expect(await search.hits('printer', OWNER)).toEqual([{ chatId: PRINTER, snippet: null }]);
  });

  it('cuts a long match to the words around it, on one line', () => {
    const long = `${'start '.repeat(20)}needle\nin the ${'middle '.repeat(30)}`;
    const snippet = snippetOf(long, ['needle'])!;
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet).toContain('needle in the');
    expect(snippet).not.toContain('\n');
    expect(snippet.length).toBeLessThan(100);
    expect(snippetOf('short', ['zzz'])).toBeNull();
  });

  it("finds the user's own name for a chat", async () => {
    await saved.mark(PRINTER, OWNER, { name: 'Harbor Dental files' });
    expect(await createChatSearch(saved).search('harbor', OWNER)).toEqual([PRINTER]);
  });

  it("never searches another account's chats", async () => {
    const search = createChatSearch(saved);
    expect(await search.search('another', OWNER)).toEqual([]);
    expect(await search.search('another', 'user-2')).toEqual([OTHERS]);
    expect(await search.search('another', null)).toEqual([]);
  });

  it('reads each chat once, and again only after it changed', async () => {
    const read = vi.spyOn(saved, 'read');
    const search = createChatSearch(saved);
    await search.search('backups', OWNER);
    await search.search('backu', OWNER);
    await search.search('printer', OWNER);
    expect(read).toHaveBeenCalledTimes(2);
    clock += 10;
    await saved.append(PRINTER, { type: 'text_delta', text: 'Share moved; the toner is low.' });
    expect(await search.search('toner', OWNER)).toEqual([PRINTER]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('forgets a deleted chat', async () => {
    const search = createChatSearch(saved);
    expect(await search.search('printer', OWNER)).toEqual([PRINTER]);
    await saved.remove(PRINTER, OWNER);
    expect(await search.search('printer', OWNER)).toEqual([]);
    expect(search.size()).toBe(1);
  });

  it('never opens a chat\'s screenshots, and finds the chat by its words', async () => {
    const SHOT_CHAT = 'aa2f3e45-3333-4a3c-9e55-2f0c1f6a7d10';
    await chat(SHOT_CHAT, [
      { type: 'user_message', text: 'Show the login screen of prod-rdp-1' },
      { type: 'tool_result', id: 't1', output: 'shot taken', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }] },
    ]);
    const shotFiles = fs.readdirSync(dir).filter((n) => n.endsWith('.shot'));
    expect(shotFiles).toHaveLength(1);
    const readFile = vi.spyOn(fs, 'readFileSync');
    expect(await createChatSearch(saved).search('login screen', OWNER)).toEqual([SHOT_CHAT]);
    expect(readFile.mock.calls.some(([file]) => String(file).endsWith('.shot'))).toBe(false);
  });
});
