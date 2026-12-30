// @vitest-environment node
// A quiet chat whose provider cannot open it again, through the real chat host, saved chats, chat IPC
// and the phone's chat actions: the window and the phone each get the reason, the chat stays open on
// both, and the next message after the cause is fixed opens it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import type { ProviderChat } from '../../services/chats/chat-host.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { registerChatHandlers } = await import('../chats.js');
const { createRemoteChats } = await import('../remote-chats.js');
const { CHAT_IDLE_STOP_MS, ChatHost } = await import('../../services/chats/chat-host.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { savedResume } = await import('../../services/chats/saved-resume.js');
const { savedEventTap } = await import('../../services/chats/saved-event-tap.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const VIEWER = 'user-1';
const SIGNED_OUT = 'Codex is signed out. Sign in to Codex, then try again.';

class ReplyingChat implements ProviderChat {
  running = false;
  sent: string[] = [];
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    this.emit({ type: 'conversation', id: 'thread-1', model: null });
    this.emit({ type: 'user_message', text, id: `m-${this.sent.length}` });
  }
  finish() {
    this.running = false;
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
  suspend() {}
  async setModel() {}
}

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

function app() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-wake-fails-'));
  dirs.push(dir);
  const saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => Date.now() });
  const tap = savedEventTap(saved);
  const recorder = chatRecorder({ store: () => tap.store, ownerId: () => VIEWER, scrub: () => null, now: () => Date.now() });
  const providers: ReplyingChat[] = [];
  const opening = { error: null as Error | null };
  const made = (emit: (e: ChatEvent) => void) => {
    const chat = new ReplyingChat(emit);
    providers.push(chat);
    return chat;
  };
  const host = new ChatHost(
    { codex: (_id, emit) => made(emit) },
    (envelope) => void recorder.record(envelope),
    () => CHAT_ID,
    recorder.started,
    {
      codex: async (_id, emit) => {
        if (opening.error) throw opening.error;
        return made(emit);
      },
    },
    { now: () => Date.now(), closeSessions: async () => {}, reopen: (chatId) => savedResume(tap.store, chatId, VIEWER) },
  );
  const chat = {
    host,
    saved: tap.store,
    recorder,
    viewerId: () => VIEWER,
    search: createChatSearch(saved),
    autoDeleteDays: () => 0,
    scrub: () => null,
    removeWorkFolder: () => {},
    now: () => Date.now(),
    fullAutoAllowed: () => true,
    lastApprovalMode: () => undefined,
    rememberApprovalMode: () => {},
  };
  const ipc = new FakeIpc();
  registerChatHandlers(chat, ipc);
  const phone = createRemoteChats({
    chat,
    questions: () => [],
    answer: () => 'accepted',
    callKey: Buffer.alloc(32, 3),
    hostName: () => 'Desk',
    openVaults: () => [],
    onSaved: tap.onSaved,
    sessionPictures: { owned: () => [], openName: () => null, take: async () => ({ kind: 'text' as const, lines: [] }) },
    hostState: () => ({ needsUnlock: false, lockedVaults: [] }),
  });
  const windowRead = async () => ((await ipc.invoke('chat_saved_read', { chatId: CHAT_ID })) as { chat: { live: boolean } }).chat;
  return { host, ipc, phone, providers, opening, windowRead };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('a quiet chat that cannot open again', () => {
  it('gives the window and the phone the reason each time, stays open on both, and opens once the cause is fixed', async () => {
    const a = app();
    a.host.start('codex');
    await a.host.send(CHAT_ID, a.host.typed('Check the backups'));
    a.providers[0].finish();
    await settle();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    a.opening.error = new Error(SIGNED_OUT);

    await expect(a.ipc.invoke('chat_send', { chatId: CHAT_ID, text: 'And the logs' })).rejects.toThrow(SIGNED_OUT);
    await expect(a.ipc.invoke('chat_send', { chatId: CHAT_ID, text: 'And the logs' })).rejects.toThrow(SIGNED_OUT);
    await expect(a.ipc.invoke('chat_set_model', { chatId: CHAT_ID, model: 'gpt-5' })).rejects.toThrow(SIGNED_OUT);
    expect((await a.windowRead()).live).toBe(true);

    await expect(a.phone.send(CHAT_ID, 'And the logs')).rejects.toThrow(SIGNED_OUT);
    await expect(a.phone.change(CHAT_ID, { kind: 'model', model: 'gpt-5' })).rejects.toThrow(SIGNED_OUT);
    expect((await a.phone.read(CHAT_ID, null, 50)).live).toBe(true);

    a.opening.error = null;
    await a.phone.send(CHAT_ID, 'And the logs');
    expect(a.providers).toHaveLength(2);
    expect(a.providers[1].sent).toEqual(['And the logs']);
    expect(a.host.isRunning(CHAT_ID)).toBe(true);
  });
});
