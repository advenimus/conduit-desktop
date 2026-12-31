// @vitest-environment node
// With chats not saved on this computer, the saved chats keep a chat's events in memory until quit. A
// chat that goes quiet lets go of what the host holds, and still reads and opens again from that copy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_IDLE_STOP_MS, ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent } from '../chat-events.js';
import { chatRecorder } from '../chat-recorder.js';
import { createSavedChats, type SavedChats } from '../saved-chats.js';
import { savedResume } from '../saved-resume.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OWNER = 'user-1';

class FakeChat implements ProviderChat {
  sent: string[] = [];
  running = false;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    this.emit({ type: 'conversation', id: 'session-1', model: null });
    this.emit({ type: 'user_message', text, id: `m-${this.sent.length}` });
    this.emit({ type: 'text_delta', text: `Done: ${text}` });
    this.running = false;
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
  suspend() {}
}

let store: SavedChats;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-unsaved-quiet-')), 'saved');
  store = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => false, dir: () => dir, now: () => 1000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setUp() {
  const recorder = chatRecorder({ store: () => store, ownerId: () => OWNER, scrub: () => null, now: () => 1000 });
  const resumed: FakeChat[] = [];
  const host = new ChatHost(
    { claude: (_id, emit) => new FakeChat(emit) },
    (envelope) => void recorder.record(envelope),
    () => CHAT_ID,
    recorder.started,
    {
      claude: async (_id, emit) => {
        const chat = new FakeChat(emit);
        resumed.push(chat);
        return chat;
      },
    },
    { now: () => 0, closeSessions: async () => {}, reopen: (chatId) => savedResume(store, chatId, OWNER) },
  );
  return { host, resumed };
}

describe('a chat that is not saved on this computer', () => {
  it('reads and opens again after going quiet, from the copy kept in memory', async () => {
    const { host, resumed } = setUp();
    const chatId = host.start('claude');
    await host.send(chatId, host.typed('Check the backups'));
    expect(await store.status()).toBe('not_saved');
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(host.isOpen(chatId)).toBe(true);

    const read = await store.read(chatId, OWNER);
    expect(read?.events.map((e) => e.type)).toEqual(['conversation', 'user_message', 'text_delta', 'turn_ended']);

    await host.send(chatId, host.typed('And the logs'));
    expect(resumed).toHaveLength(1);
    expect(resumed[0].sent).toEqual(['And the logs']);
    expect((await store.read(chatId, OWNER))?.events.filter((e) => e.type === 'user_message')).toHaveLength(2);
  });
});
