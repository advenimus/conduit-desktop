// @vitest-environment node
// A chat the host let go of while quiet, opened in the window through the real chat host, recorder,
// saved chats and chat IPC: the window's read holds the whole chat up to the event number it names,
// while the chat is quiet and while its next reply starts, and every event after that number joins
// it with nothing missing or twice.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';
import type { ChatEvent, ChatEventEnvelope, LiveChatEvent } from '../../services/chats/chat-events.js';
import type { ProviderChat } from '../../services/chats/chat-host.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { registerChatHandlers } = await import('../chats.js');
const { CHAT_IDLE_STOP_MS, ChatHost } = await import('../../services/chats/chat-host.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { savedResume } = await import('../../services/chats/saved-resume.js');
const { applyChatEvents, newTranscript } = await import('../../services/chats/chat-events.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const VIEWER = 'user-1';

/** A provider that streams its reply in parts when told, and names its conversation as Claude Code does. */
class StreamingChat implements ProviderChat {
  running = false;
  /** `named`: opened again on its saved conversation, it names none anew. */
  constructor(
    readonly emit: (e: ChatEvent) => void,
    private named = false,
  ) {}
  async send(text: string) {
    this.running = true;
    if (!this.named) this.emit({ type: 'conversation', id: 'session-1', model: null });
    this.named = true;
    this.emit({ type: 'user_message', text, id: `m-${text}` });
  }
  stream(text: string) {
    this.emit({ type: 'text_delta', text });
  }
  finish() {
    this.running = false;
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
  suspend() {}
}

interface WindowEnvelope extends ChatEventEnvelope {
  seq: number;
}

interface WindowRead {
  events: ChatEvent[];
  live: boolean;
  seq: number;
}

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

/** saved: chats go to disk. not_saved: no usable secret store. fallen_back: the key could not be made at the first write. */
type Saving = 'saved' | 'not_saved' | 'fallen_back';

function app(saving: Saving = 'saved') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-quiet-read-'));
  dirs.push(dir);
  const secureStore = fakeSecureStore();
  secureStore.encryptFails = saving === 'fallen_back';
  const saved = createSavedChats({ secureStore, storeUsable: async () => saving !== 'not_saved', dir: () => dir, now: () => Date.now() });
  const recorder = chatRecorder({ store: () => saved, ownerId: () => VIEWER, scrub: () => null, now: () => Date.now() });
  const providers: StreamingChat[] = [];
  const made = (emit: (e: ChatEvent) => void, named = false) => {
    const chat = new StreamingChat(emit, named);
    providers.push(chat);
    return chat;
  };
  /** What the window is sent: every event with its number, as the main process sends it. */
  const feed: WindowEnvelope[] = [];
  /** Every event the host published, in order: the chat as it really is. */
  const published: LiveChatEvent[] = [];
  const host = new ChatHost(
    { claude: (_id, emit) => made(emit) },
    (envelope) => {
      published.push(envelope.event);
      feed.push({ ...envelope, seq: recorder.record(envelope) });
    },
    () => CHAT_ID,
    recorder.started,
    {
      claude: async (_id, emit) => {
        const chat = made(emit, true);
        emit({ type: 'model', current: null, choices: [] });
        return chat;
      },
    },
    { now: () => Date.now(), closeSessions: async () => {}, reopen: (chatId) => savedResume(saved, chatId, VIEWER) },
  );
  const ipc = new FakeIpc();
  registerChatHandlers(
    { host, saved, recorder, viewerId: () => VIEWER, search: createChatSearch(saved), autoDeleteDays: () => 0, scrub: () => null, removeWorkFolder: () => {}, now: () => Date.now(), fullAutoAllowed: () => true, lastApprovalMode: () => undefined, rememberApprovalMode: () => {} },
    ipc,
  );
  const read = async () => ((await ipc.invoke('chat_saved_read', { chatId: CHAT_ID })) as { chat: WindowRead }).chat;
  /** The window's chat: the read, then each event sent after the number it names, as the chat store joins them. */
  const joined = (opened: WindowRead) => applyChatEvents(newTranscript('claude'), [...opened.events, ...feed.filter((e) => e.seq > opened.seq).map((e) => e.event)]);
  const truth = () => applyChatEvents(newTranscript('claude'), published);
  return { host, providers, feed, published, read, joined, truth, saved, dir };
}

/** Lets the saved chats' queued writes and reads run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('a chat the host let go of, opened in the window', () => {
  it('reads whole while quiet, numbered up to its last event, and still open', async () => {
    const a = app();
    a.host.start('claude');
    await a.host.send(CHAT_ID, a.host.typed('Check the backups'));
    a.providers[0].stream('All four ');
    a.providers[0].stream('passed.');
    a.providers[0].finish();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(a.host.isRunning(CHAT_ID)).toBe(false);

    const opened = await a.read();
    expect(opened.live).toBe(true);
    expect(opened.seq).toBe(a.feed.length);
    expect(applyChatEvents(newTranscript('claude'), opened.events)).toEqual(a.truth());
  });

  it('joins up with the events after it, read while the next reply opens the chat again and while it streams', async () => {
    const a = app();
    a.host.start('claude');
    await a.host.send(CHAT_ID, a.host.typed('Check the backups'));
    a.providers[0].stream('All four passed.');
    a.providers[0].finish();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);

    const sending = a.host.send(CHAT_ID, a.host.typed('And the logs'));
    const whileOpening = a.read();
    await sending;
    const resumed = a.providers[1];
    resumed.stream('Two warnings, ');
    const whileStreaming = a.read();
    resumed.stream('no errors.');
    await settle();
    resumed.finish();
    await settle();

    for (const opened of [await whileOpening, await whileStreaming]) {
      expect(opened.live).toBe(true);
      expect(a.joined(opened)).toEqual(a.truth());
    }
    expect((await whileStreaming).events.at(-1)).toEqual({ type: 'text_delta', text: 'Two warnings, ' });
    expect(a.feed.map((e) => e.seq)).toEqual(a.feed.map((_, i) => i + 1));
  });

  for (const saving of ['not_saved', 'fallen_back'] as const) {
    it(`keeps the only copy of a chat that is not on disk (${saving}): it reads whole while quiet and takes its next message`, async () => {
      const a = app(saving);
      a.host.start('claude');
      await a.host.send(CHAT_ID, a.host.typed('Check the backups'));
      a.providers[0].stream('All four passed.');
      a.providers[0].finish();
      await settle();
      expect(await a.saved.status()).toBe('not_saved');
      expect(fs.readdirSync(a.dir).filter((name) => name.endsWith('.chat'))).toEqual([]);
      await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
      expect(a.providers[0].running).toBe(false);

      const quiet = await a.read();
      expect(quiet.live).toBe(true);
      expect(applyChatEvents(newTranscript('claude'), quiet.events)).toEqual(a.truth());

      await a.host.send(CHAT_ID, a.host.typed('And the logs'));
      expect(a.providers).toHaveLength(2);
      a.providers[1].stream('Two warnings.');
      a.providers[1].finish();
      await settle();
      expect(a.joined(quiet)).toEqual(a.truth());
      expect(applyChatEvents(newTranscript('claude'), (await a.read()).events)).toEqual(a.truth());
    });
  }
});
