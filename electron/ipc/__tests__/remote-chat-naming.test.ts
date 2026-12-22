// @vitest-environment node
// A chat a paired phone starts is named as a desktop chat is: the trigger is the host taking the chat's
// first message, whatever sent it. The host, the recorder, the saved chats and the namer are the real
// ones; only the provider and the naming run are fakes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import { NO_CHAT_DEFAULTS } from '../../services/chats/chat-defaults.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { createRemoteChats } = await import('../remote-chats.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { savedEventTap } = await import('../../services/chats/saved-event-tap.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { ChatHost } = await import('../../services/chats/chat-host.js');
const { chatNamer } = await import('../../services/chats/chat-namer.js');
const { chatListChanged, onChatListChanged } = await import('../../services/chats/chat-list-changes.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { setChatTitleSource } = await import('../../services/chats/chat-title-now.js');
type Question = import('../../services/approval-queue.js').Question;
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const FIRST = 'Why did the nightly backup on db-01 fail?';

function setup() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-remote-naming-')), 'saved');
  let clock = 1000;
  const saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => (clock += 1) });
  const tap = savedEventTap(saved);
  setChatTitleSource((chatId) => saved.titleNow(chatId));
  const pending: Question[] = [];
  const recorder = chatRecorder({ store: () => tap.store, ownerId: () => 'user-1', scrub: () => null, now: () => clock });
  const asked: string[] = [];
  let answer: (reply: string) => void = () => {};
  const namer = chatNamer({
    on: () => true,
    ask: (request) => {
      asked.push(request.text);
      return new Promise((resolve) => (answer = resolve));
    },
    scrub: (title) => title,
    save: (chatId, title) => saved.nameAutomatically(chatId, title),
    named: () => chatListChanged(),
  });
  tap.onSaved((chatId, event) => namer.saved(chatId, event));
  const provider = (_chatId: string, emit: (event: ChatEvent) => void) => ({
    running: false,
    send: async (text: string) => {
      emit({ type: 'user_message', text });
      emit({ type: 'turn_ended', outcome: 'done' });
    },
    interrupt: async () => {},
    close: () => {},
  });
  const host = new ChatHost(
    { claude: provider },
    (envelope) => recorder.record(envelope),
    () => CHAT_ID,
    (chatId, p) => {
      recorder.started(chatId, p);
      namer.started(chatId, p);
    },
  );
  const marked = vi.fn();
  const remote = createRemoteChats({
    chat: {
      host,
      saved: tap.store,
      viewerId: () => 'user-1',
      search: createChatSearch(saved),
      autoDeleteDays: () => 0,
      scrub: () => null,
      removeWorkFolder: () => {},
      now: () => 5000,
      fullAutoAllowed: () => true,
      lastApprovalMode: () => 'ask',
      rememberApprovalMode: () => {},
      chatDefaults: () => NO_CHAT_DEFAULTS,
    },
    questions: () => pending,
    answer: () => 'accepted',
    callKey: Buffer.alloc(32, 3),
    hostName: () => 'Desk',
    openVaults: () => [],
    onSaved: tap.onSaved,
    sessionPictures: { owned: () => [], openName: () => null, take: async () => null },
    hostState: () => ({ needsUnlock: false, lockedVaults: [] }),
    marked,
  });
  const listChanged = vi.fn();
  stopListening = onChatListChanged(listChanged);
  const title = async () => (await remote.list()).chats.find((c) => c.chatId === CHAT_ID)?.title ?? null;
  return { remote, namer, asked, answer: (reply: string) => answer(reply), listChanged, marked, title, pending };
}

let stopListening: () => void = () => {};

afterEach(() => {
  stopListening();
  setChatTitleSource(null);
  vi.restoreAllMocks();
});

describe('a chat started from a paired phone', () => {
  it('is named after the first message the phone sent, and the list change goes out for the phone to list again', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const s = setup();
    const { chatId } = await s.remote.start({ provider: 'claude' }, FIRST);
    expect(chatId).toBe(CHAT_ID);
    expect(s.asked).toEqual([FIRST]);
    expect(await s.title()).toBe('Why did the nightly backup on db-01 fail');
    expect(s.listChanged).not.toHaveBeenCalled();

    s.answer('Backup failure on db-01');
    await s.namer.idle();
    expect(s.listChanged).toHaveBeenCalledTimes(1);
    expect(await s.title()).toBe('Backup failure on db-01');
    expect((await s.remote.settings(CHAT_ID)).title).toBe('Backup failure on db-01');
  });

  it('names the chat by its made name in a question the phone sees, though the question was asked before the name came', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const s = setup();
    await s.remote.start({ provider: 'claude' }, FIRST);
    s.pending.push({
      request_id: 'q-1', kind: 'normal', choices: ['once', 'asset_in_chat', 'deny'], vault: { id: 'lin-work', name: 'Work' }, agent_name: 'Claude',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'db-01', summary: 'tail backup.log' },
      chat: { id: CHAT_ID, name: 'Why did the nightly backup on db-01 fail' }, mode: 'ask', self_declared: false, tool_call_id: 'toolu_01',
    });
    expect((await s.remote.list()).needsYou[0]?.chat?.name).toBe('Why did the nightly backup on db-01 fail');
    s.answer('Backup failure on db-01');
    await s.namer.idle();
    expect((await s.remote.list()).needsYou[0]?.chat?.name).toBe('Backup failure on db-01');
  });

  it('keeps the name the phone gives while the name is being made: it is the user’s own', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const s = setup();
    await s.remote.start({ provider: 'claude' }, FIRST);
    await s.remote.mark(CHAT_ID, { name: 'Named on the phone' });
    expect(s.marked).toHaveBeenCalledWith(CHAT_ID);

    s.answer('Backup failure on db-01');
    await s.namer.idle();
    expect(await s.title()).toBe('Named on the phone');
    expect(s.listChanged).not.toHaveBeenCalled();
    await s.remote.mark(CHAT_ID, { name: '' });
    expect(await s.title()).toBe('Why did the nightly backup on db-01 fail');
  });
});
