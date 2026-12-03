// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import type { Question } from '../../services/approval-queue.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { createRemoteChats } = await import('../remote-chats.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { savedEventTap } = await import('../../services/chats/saved-event-tap.js');
const { RemoteChatNotFound } = await import('../../services/remote/remote-chats.js');

const MINE = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const RUNNING = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const THEIRS = '9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10';
const ASKING = 'a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10';
const OPEN_VAULTS: Record<string, string> = { 'lin-work': 'Work', 'tv-clinic': 'Clinic' };

function question(over: Partial<Question> = {}): Question {
  return {
    request_id: 'q-1',
    kind: 'normal',
    choices: ['once', 'asset_in_chat', 'deny'],
    vault: { id: 'lin-work', name: 'Work' },
    agent_name: 'Claude',
    detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'echo hunter2' },
    chat: { id: ASKING, name: 'Fix the web server' },
    mode: 'ask_for_changes',
    self_declared: false,
    ...over,
  };
}

function setup() {
  const host = {
    start: vi.fn((_provider: string, _options: unknown) => 'new-chat'),
    send: vi.fn(async (_chatId: string, _text: string) => {}),
    close: vi.fn(),
    setModel: vi.fn(async () => {}),
    setApprovalMode: vi.fn(),
    setReach: vi.fn(),
    isOpen: vi.fn((id: string) => id === RUNNING || id === 'new-chat'),
    isRunning: vi.fn((id: string) => id === RUNNING),
    rewindPlan: vi.fn(() => null),
    rewind: vi.fn(async () => {}),
    switchBack: vi.fn(async () => {}),
    resume: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved?: readonly unknown[], _ownWords?: string | null) => {}),
  };
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-remote-chats-')), 'saved');
  let clock = 1000;
  const saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => (clock += 1) });
  const tap = savedEventTap(saved);
  const listening = { count: 0 };
  const onSaved: typeof tap.onSaved = (listener) => {
    listening.count += 1;
    const stop = tap.onSaved(listener);
    return () => {
      listening.count -= 1;
      return stop();
    };
  };
  const lastMode = { value: 'full_auto' as unknown };
  const pending: Question[] = [];
  const scrub = { fn: ((text: string) => text.replaceAll('hunter2', '[secret]')) as ((text: string) => string) | null };
  const chat = {
    host,
    saved: tap.store,
    viewerId: () => 'user-1',
    search: createChatSearch(saved),
    autoDeleteDays: () => 0,
    scrub: () => scrub.fn,
    removeWorkFolder: vi.fn(),
    now: () => 5000,
    lastApprovalMode: () => lastMode.value,
    rememberApprovalMode: (mode: string) => {
      lastMode.value = mode;
    },
    reach: { openVaultName: (id: string) => OPEN_VAULTS[id] ?? null, of: () => null },
  };
  const remote = createRemoteChats({
    chat,
    questions: () => pending,
    hostName: () => 'Desk',
    openVaults: () => Object.entries(OPEN_VAULTS).map(([id, name]) => ({ id, name })),
    onSaved,
  });
  return { host, saved: tap.store, remote, lastMode, pending, scrub, listening };
}

async function savedChat(saved: ReturnType<typeof setup>['saved'], chatId: string, events: ChatEvent[], ownerId = 'user-1') {
  saved.begin({ chatId, provider: 'codex', ownerId, createdAt: 1 });
  for (const e of events) await saved.append(chatId, e);
}

const said = (text: string): ChatEvent => ({ type: 'user_message', text });
const replied: ChatEvent = { type: 'turn_ended', outcome: 'done' };

describe('the chats a paired phone reaches', () => {
  it('lists only the account’s chats, each with what it is doing and the questions waiting in it', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('idle chat'), replied]);
    await savedChat(s.saved, RUNNING, [said('running chat')]);
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    await savedChat(s.saved, THEIRS, [said('another account')], 'user-2');
    s.pending.push(question(), question({ request_id: 'q-2', chat: null, agent_name: 'my-script', self_declared: true }));
    const list = await s.remote.list();
    const rows = Object.fromEntries(list.chats.map((c) => [c.chatId, [c.activity, c.questions, c.title]]));
    expect(rows).toEqual({ [MINE]: ['idle', 0, 'idle chat'], [RUNNING]: ['running', 0, 'running chat'], [ASKING]: ['needs_you', 1, 'asking chat'] });
    expect(list.needsYou.map((q) => [q.requestId, q.chat?.id ?? null, q.selfDeclared])).toEqual([['q-1', ASKING, false], ['q-2', null, true]]);
  });

  it('never shows a secret value in a question, and leaves out a question of a chat the account cannot see', async () => {
    const s = setup();
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    s.pending.push(question(), question({ request_id: 'q-3', chat: { id: THEIRS, name: 'not yours' } }));
    const { needsYou } = await s.remote.list();
    expect(needsYou.map((q) => q.requestId)).toEqual(['q-1']);
    expect(JSON.stringify(needsYou)).not.toContain('hunter2');
    expect(needsYou[0]).toEqual({
      requestId: 'q-1',
      kind: 'normal',
      choices: ['once', 'asset_in_chat', 'deny'],
      vault: { id: 'lin-work', name: 'Work' },
      agentName: 'Claude',
      selfDeclared: false,
      chat: { id: ASKING, name: 'Fix the web server' },
      mode: 'ask_for_changes',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'echo [secret]' },
    });
    s.scrub.fn = () => {
      throw new Error('vault gone');
    };
    const withheld = (await s.remote.list()).needsYou[0];
    expect(withheld).toMatchObject({
      agentName: '[not shown: could not be checked for secrets]',
      chat: { id: ASKING, name: '[not shown: could not be checked for secrets]' },
      detail: { type: 'tool_call' },
    });
    expect(JSON.stringify(withheld)).not.toContain('echo');
    s.pending.splice(0, 1, question({ agent_name: null }));
    expect((await s.remote.list()).needsYou[0].agentName).toBeNull();
  });

  it('scrubs every text of a question, however deep, and keeps a missing agent name and mode missing', async () => {
    const s = setup();
    s.pending.push(
      question({
        chat: null,
        agent_name: null,
        mode: undefined,
        detail: {
          type: 'type_secret',
          secrets: [{ secret_kind: 'credential', target_id: 'e1', target_name: 'db hunter2', owner_name: null, part: 'password' }],
          destination: { kind: 'session', name: 'shell', connection_type: 'local', address: 'hunter2.example' },
          count: 2,
          final: true,
        } as unknown as Question['detail'],
      }),
    );
    const [q] = (await s.remote.list()).needsYou;
    expect([q.agentName, q.chat, q.mode]).toEqual([null, null, null]);
    expect(q.detail).toEqual({
      type: 'type_secret',
      secrets: [{ secret_kind: 'credential', target_id: 'e1', target_name: 'db [secret]', owner_name: null, part: 'password' }],
      destination: { kind: 'session', name: 'shell', connection_type: 'local', address: '[secret].example' },
      count: 2,
      final: true,
    });
  });

  it('shows a chat a restart stopped while it worked as paused', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('working'), { type: 'conversation', id: 'thread-1', model: null }, { type: 'text_delta', text: 'half' }]);
    expect((await s.remote.list()).chats.map((c) => c.activity)).toEqual(['paused']);
  });

  it('reads a page of a chat, newest first by default, without its pictures', async () => {
    const s = setup();
    const events: ChatEvent[] = Array.from({ length: 5 }, (_, i) => said(`m${i}`));
    events.push({ type: 'tool_result', id: 't1', output: 'shot', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }] });
    await savedChat(s.saved, MINE, events);
    const last = await s.remote.read(MINE, null, 2);
    expect(last).toEqual({ chatId: MINE, provider: 'codex', total: 6, from: 4, events: [said('m4'), { type: 'tool_result', id: 't1', output: 'shot', isError: false }], live: false, running: false });
    expect((await s.remote.read(MINE, 4, 3)).events).toEqual([said('m1'), said('m2'), said('m3')]);
    expect(await s.remote.read(MINE, 1, 50)).toMatchObject({ from: 0, events: [said('m0')] });
    expect(await s.remote.read(MINE, 99, 2)).toMatchObject({ from: 4, total: 6 });
  });

  it('does not read, send to or watch a chat of another account, or one that is not there', async () => {
    const s = setup();
    await savedChat(s.saved, THEIRS, [said('x')], 'user-2');
    await expect(s.remote.read(THEIRS, null, 10)).rejects.toBeInstanceOf(RemoteChatNotFound);
    await expect(s.remote.send(THEIRS, 'hi')).rejects.toBeInstanceOf(RemoteChatNotFound);
    await expect(s.remote.watch(THEIRS)).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.listening.count).toBe(0);
    await expect(s.remote.send('no-such-chat', 'hi')).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.host.send).not.toHaveBeenCalled();
    expect(s.host.resume).not.toHaveBeenCalled();
  });

  it('sends to an open chat as the desktop does, and continues a saved one that is not open with the message', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('one')]);
    await savedChat(s.saved, MINE, [said('one'), { type: 'conversation', id: 'thread-1', model: null }, replied]);
    await s.remote.send(RUNNING, 'two');
    expect(s.host.send).toHaveBeenCalledWith(RUNNING, 'two');
    await s.remote.send(MINE, 'again');
    expect(s.host.resume).toHaveBeenCalledWith(MINE, 'codex', { conversationId: 'thread-1', model: null }, expect.any(Array), 'again');
  });

  it('starts a chat with the same checks as New chat, then sends its first message', async () => {
    const s = setup();
    expect(await s.remote.start({ provider: 'claude', approvalMode: 'ask', reach: ['tv-clinic'] }, 'go')).toEqual({ chatId: 'new-chat' });
    expect(s.host.start).toHaveBeenCalledWith('claude', { approvalMode: 'ask', reach: { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] } });
    expect(s.host.send).toHaveBeenCalledWith('new-chat', 'go');
    expect(s.lastMode.value).toBe('ask');
    await s.remote.start({ provider: 'codex' }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('codex', { approvalMode: 'ask' });
  });

  it('refuses a new chat on an unknown provider or mode, or reaching a vault that is not open, and starts nothing', async () => {
    const s = setup();
    await expect(s.remote.start({ provider: 'gemini' }, 'go')).rejects.toThrow('Unknown chat provider.');
    await expect(s.remote.start({ provider: 'claude', approvalMode: 'yolo' }, 'go')).rejects.toThrow('That is not an approval mode.');
    await expect(s.remote.start({ provider: 'claude', reach: ['locked-vault'] }, 'go')).rejects.toThrow('That vault is not open.');
    await expect(s.remote.start({ provider: 'claude', reach: [] }, 'go')).rejects.toThrow();
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('closes a new chat whose first message could not be sent', async () => {
    const s = setup();
    s.host.send.mockRejectedValueOnce(new Error('Claude Code is not installed.'));
    await expect(s.remote.start({ provider: 'claude' }, 'go')).rejects.toThrow('Claude Code is not installed.');
    expect(s.host.close).toHaveBeenCalledWith('new-chat');
  });

  it('says which vaults a new chat can be limited to and the mode it starts in', async () => {
    const s = setup();
    expect(await s.remote.info()).toEqual({
      hostName: 'Desk',
      newChat: { providers: ['claude', 'codex'], approvalMode: 'full_auto', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }] },
    });
  });

  it('watches a chat: the events saved so far, then each one saved after, with its index and without pictures', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('a'), said('b')]);
    const appending = s.saved.append(MINE, said('c'));
    const watch = await s.remote.watch(MINE);
    await appending;
    expect(watch.events).toEqual([said('a'), said('b'), said('c')]);
    const got: [number, ChatEvent][] = [];
    void s.saved.append(MINE, said('d'));
    watch.listen((i, e) => got.push([i, e]));
    await s.saved.append(MINE, { type: 'tool_result', id: 't', output: 'o', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AA==' }] });
    await s.saved.append('9d2f3e45-0000-4a3c-9e55-2f0c1f6a7d10', said('other chat'));
    await s.saved.append(MINE, said('f'));
    expect(got).toEqual([[3, said('d')], [4, { type: 'tool_result', id: 't', output: 'o', isError: false }], [5, said('f')]]);
    watch.stop();
    expect(s.listening.count).toBe(0);
    await s.saved.append(MINE, said('e'));
    expect(got).toHaveLength(3);
  });
});
