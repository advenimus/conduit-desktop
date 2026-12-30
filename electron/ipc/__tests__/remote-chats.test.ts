// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import type { Question } from '../../services/approval-queue.js';
import type { RewindPlan } from '../../services/chats/rewind-plan.js';
import type { HostUnlockState } from '../../services/remote/host-state.js';
import { NO_CHAT_DEFAULTS, readChatDefaults, type ChatDefaults } from '../../services/chats/chat-defaults.js';
import { CUT_MARKER, PAGE_EVENTS_MAX_BYTES } from '../../services/remote/phone-sized.js';
import { openSavedThrough } from './open-saved-fake.js';
import { ChatQueue } from '../../services/chats/chat-queue.js';
import { PHONE_MESSAGE_MAX_BYTES } from '../../services/remote/remote-wire.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { createRemoteChats } = await import('../remote-chats.js');
type RemoteChatsDeps = import('../remote-chats.js').RemoteChatsDeps;
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { savedEventTap } = await import('../../services/chats/saved-event-tap.js');
const { RemoteChatNotFound, RemoteNeedsUnlock } = await import('../../services/remote/remote-chats.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { newChatModels } = await import('../../services/remote/remote-chat-settings.js');
const { callTagOf } = await import('../../services/remote/remote-approvals.js');

const CALL_KEY = Buffer.alloc(32, 3);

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
    tool_call_id: 'toolu_01',
    ...over,
  };
}

function setup(opts: { queue?: InstanceType<typeof ApprovalQueue>; extra?: Partial<RemoteChatsDeps> } = {}) {
  const host = {
    start: vi.fn((_provider: string, _options: unknown) => 'new-chat'),
    send: vi.fn(async (_chatId: string, _text: string) => {}),
    interrupt: vi.fn(async (_chatId: string) => {}),
    close: vi.fn(),
    setModel: vi.fn(async () => {}),
    setEffort: vi.fn(async () => {}),
    setApprovalMode: vi.fn(async () => {}),
    setReach: vi.fn(async () => {}),
    isOpen: vi.fn((id: string) => id === RUNNING || id === 'new-chat'),
    isContinuing: vi.fn(() => false),
    begun: vi.fn(() => true),
    isRunning: vi.fn((id: string) => id === RUNNING),
    rewindPlan: vi.fn(async (_chatId: string, _messageId: string): Promise<RewindPlan | null> => null),
    rewind: vi.fn(async (_chatId: string, _messageId: string, _options: unknown) => {}),
    submit: vi.fn(async (_chatId: string, _text: string) => ({ outcome: 'sent' as const })),
    sendNow: vi.fn(async () => ({ outcome: 'sent' as const })),
    resumeWith: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved: readonly unknown[], _words: unknown) => ({ outcome: 'sent' as const })),
    queue: new ChatQueue(),
    switchBack: vi.fn(async () => {}),
    resume: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved?: readonly unknown[], _ownWords?: string | null) => {}),
  };
  const chatHost = { ...host, openSaved: openSavedThrough(host) };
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
  const fullAuto = { allowed: true };
  const defaults = { value: NO_CHAT_DEFAULTS as ChatDefaults };
  const pending: Question[] = [];
  const answered: unknown[][] = [];
  const hostState = { value: { needsUnlock: false, lockedVaults: [] } as HostUnlockState };
  const scrub = { fn: ((text: string) => text.replaceAll('hunter2', '[secret]')) as ((text: string) => string) | null };
  const chat = {
    host: chatHost,
    saved: tap.store,
    viewerId: () => 'user-1',
    search: createChatSearch(saved),
    autoDeleteDays: () => 0,
    scrub: () => scrub.fn,
    removeWorkFolder: vi.fn(),
    now: () => 5000,
    fullAutoAllowed: () => fullAuto.allowed,
    lastApprovalMode: () => lastMode.value,
    rememberApprovalMode: (mode: string) => {
      lastMode.value = mode;
    },
    chatDefaults: () => defaults.value,
    reach: { openVaultName: (id: string) => OPEN_VAULTS[id] ?? null, of: () => null },
  };
  const sessionPictures = {
    owned: vi.fn((_chatId: string) => [{ sessionId: 's1', name: 'web-01', kind: 'screen' as const }]),
    openName: vi.fn((id: string) => (id === 's1' ? 'web-01 hunter2' : null)),
    take: vi.fn(async (_chatId: string, _sessionId: string, _maxWidth: number) => ({ kind: 'text' as const, lines: ['$ ls'] })),
  };
  const remote = createRemoteChats({
    chat,
    questions: () => (opts.queue ? opts.queue.listPending() : pending),
    answer: (requestId, answer, by) => {
      answered.push([requestId, answer, by]);
      return opts.queue ? opts.queue.answer(requestId, answer, by) : 'accepted';
    },
    callKey: CALL_KEY,
    hostName: () => 'Desk',
    openVaults: () => Object.entries(OPEN_VAULTS).map(([id, name]) => ({ id, name })),
    onSaved,
    sessionPictures,
    hostState: () => hostState.value,
    ...opts.extra,
  });
  return { host, saved: tap.store, remote, lastMode, fullAuto, defaults, pending, answered, scrub, listening, sessionPictures, hostState };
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

  it('lists each terminal chat running here after the saved chats, as what it is and whether it works, and nothing it says', async () => {
    const TERMINAL = '5c1d2e3f-4a5b-4c6d-8e7f-901234567890';
    const s = setup({ extra: { terminalChats: () => [{ id: TERMINAL, provider: 'codex', startedAt: 1000, active: true, live: true }] } });
    await savedChat(s.saved, MINE, [said('idle chat')]);
    const list = await s.remote.list();
    expect(list.chats.map((c) => c.chatId)).toEqual([MINE, TERMINAL]);
    expect(list.chats[0]).not.toHaveProperty('kind');
    expect(list.chats[1]).toEqual({
      kind: 'terminal', chatId: TERMINAL, provider: 'codex', title: 'Codex in a terminal', createdAt: 1000, updatedAt: 1000,
      pinned: false, archived: false, activity: 'running', questions: 0, scheduleId: null, scheduleName: null, ranLate: false, failed: false,
    });
  });

  it('refuses every request about a terminal chat: it opens only on the host', async () => {
    const TERMINAL = '5c1d2e3f-4a5b-4c6d-8e7f-901234567890';
    const s = setup({ extra: { terminalChats: () => [{ id: TERMINAL, provider: 'claude', startedAt: 1000, active: false, live: false }] } });
    const r = s.remote;
    const tries: Array<[string, () => Promise<unknown>]> = [
      ['read', () => r.read(TERMINAL, null, 50)],
      ['watch', () => r.watch(TERMINAL)],
      ['send', () => r.send(TERMINAL, 'hi')],
      ['stop', () => r.stop(TERMINAL)],
      ['settings', () => r.settings(TERMINAL)],
      ['continue', () => r.continue(TERMINAL)],
      ['rename', () => r.mark(TERMINAL, { name: 'Mine' })],
      ['pin', () => r.mark(TERMINAL, { pinned: true })],
      ['archive', () => r.mark(TERMINAL, { archived: true })],
      ['switch back', () => r.switchBack(TERMINAL, 'p')],
      ['change', () => r.change(TERMINAL, { kind: 'model', model: null })],
      ['rewind plan', () => r.rewindPlan(TERMINAL, 'm')],
      ['rewind', () => r.rewind(TERMINAL, 'm', false)],
      ['picture', () => r.picture(TERMINAL, 0, 0)],
      ['sessions', () => r.sessions(TERMINAL)],
      ['memory undo', () => r.memoryUndo(TERMINAL, 'n')],
    ];
    for (const [name, call] of tries) await expect(call(), name).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(await r.question('q-none')).toBeNull();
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
      call: callTagOf(CALL_KEY, question()),
      title: 'Run a command on web-1?',
      why: 'This chat is in Ask for changes, so changes need your OK.',
      toolCallId: 'toolu_01',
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

  it('reads a page of a chat, newest first by default, each picture named without its data', async () => {
    const s = setup();
    const events: ChatEvent[] = Array.from({ length: 5 }, (_, i) => said(`m${i}`));
    events.push({ type: 'tool_result', id: 't1', output: 'shot', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }] });
    await savedChat(s.saved, MINE, events);
    const last = await s.remote.read(MINE, null, 2);
    expect(last).toEqual({
      chatId: MINE,
      provider: 'codex',
      total: 6,
      from: 4,
      events: [said('m4'), { type: 'tool_result', id: 't1', output: 'shot', isError: false, images: [{ kind: 'image', mediaType: 'image/png' }] }],
      live: false,
      running: false,
    });
    expect((await s.remote.read(MINE, 4, 3)).events).toEqual([said('m1'), said('m2'), said('m3')]);
    expect(await s.remote.read(MINE, 1, 50)).toMatchObject({ from: 0, events: [said('m0')] });
    expect(await s.remote.read(MINE, 99, 2)).toMatchObject({ from: 4, total: 6 });
  });

  it('ends a page where its events would pass what one message to a phone holds, and cuts an event too large alone, saying so', async () => {
    const s = setup();
    const third = PAGE_EVENTS_MAX_BYTES / 3;
    const big = (text: string) => said(text.repeat(third));
    const huge = { type: 'tool_result', id: 't1', output: 'z'.repeat(PHONE_MESSAGE_MAX_BYTES), isError: false } as ChatEvent;
    await savedChat(s.saved, MINE, [said('m0'), big('a'), big('b'), big('c'), huge]);

    const newest = await s.remote.read(MINE, null, 50);
    expect(newest).toMatchObject({ total: 5, from: 4 });
    const cut = newest.events[0] as { output: string };
    expect(cut.output.endsWith(CUT_MARKER)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(newest))).toBeLessThan(PHONE_MESSAGE_MAX_BYTES);

    const before = await s.remote.read(MINE, 4, 50);
    expect(before.from).toBe(2);
    expect(before.events).toEqual([big('b'), big('c')]);
    expect((await s.remote.read(MINE, 2, 50)).events).toEqual([said('m0'), big('a')]);

    const watch = await s.remote.watch(MINE);
    expect((watch.events[4] as { output: string }).output.endsWith(CUT_MARKER)).toBe(true);
    watch.stop();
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

  it('starts a chat on the model and effort set for new chats on that provider', async () => {
    const s = setup();
    s.defaults.value = readChatDefaults({ models: { claude: 'opus', codex: null }, efforts: { claude: { opus: 'high' }, codex: { default: 'xhigh' } } });
    await s.remote.start({ provider: 'claude' }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('claude', { approvalMode: 'full_auto', model: 'opus', effort: 'high' });
    await s.remote.start({ provider: 'codex' }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('codex', { approvalMode: 'full_auto', effort: 'xhigh' });
  });

  it('refuses a new chat on an unknown provider or mode, or reaching a vault that is not open, and starts nothing', async () => {
    const s = setup();
    await expect(s.remote.start({ provider: 'gemini' }, 'go')).rejects.toThrow('Unknown chat provider.');
    await expect(s.remote.start({ provider: 'claude', approvalMode: 'yolo' }, 'go')).rejects.toThrow('That is not an approval mode.');
    await expect(s.remote.start({ provider: 'claude', reach: ['locked-vault'] }, 'go')).rejects.toThrow('That vault is not open.');
    await expect(s.remote.start({ provider: 'claude', reach: [] }, 'go')).rejects.toThrow();
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('gives a start sent again with the same start id the chat the first one started, also while it still starts', async () => {
    const s = setup();
    let taken = () => {};
    s.host.send.mockImplementationOnce(() => new Promise<void>((resolve) => (taken = resolve)));
    const first = s.remote.start({ provider: 'codex', startId: 'sheet-1' }, 'go');
    const again = s.remote.start({ provider: 'codex', startId: 'sheet-1' }, 'go');
    taken();
    expect(await first).toEqual({ chatId: 'new-chat' });
    expect(await again).toEqual({ chatId: 'new-chat' });
    expect(await s.remote.start({ provider: 'codex', startId: 'sheet-1' }, 'go')).toEqual({ chatId: 'new-chat' });
    expect(s.host.start).toHaveBeenCalledTimes(1);
    expect(s.host.start).toHaveBeenCalledWith('codex', { approvalMode: 'full_auto' });

    await s.remote.start({ provider: 'codex', startId: 'sheet-2' }, 'go');
    await s.remote.start({ provider: 'codex' }, 'go');
    expect(s.host.start).toHaveBeenCalledTimes(3);
  });

  it('lets a start id whose start failed start again, since it started nothing', async () => {
    const s = setup();
    s.host.send.mockRejectedValueOnce(new Error('Codex is not installed on this computer.'));
    await expect(s.remote.start({ provider: 'codex', startId: 'sheet-1' }, 'go')).rejects.toThrow('Codex is not installed on this computer.');
    expect(await s.remote.start({ provider: 'codex', startId: 'sheet-1' }, 'go')).toEqual({ chatId: 'new-chat' });
    expect(s.host.start).toHaveBeenCalledTimes(2);
  });

  it('closes a new chat whose first message could not be sent', async () => {
    const s = setup();
    s.host.send.mockRejectedValueOnce(new Error('Claude Code is not installed.'));
    await expect(s.remote.start({ provider: 'claude' }, 'go')).rejects.toThrow('Claude Code is not installed.');
    expect(s.host.close).toHaveBeenCalledWith('new-chat');
  });

  it('says which vaults a new chat can be limited to and the mode it starts in', async () => {
    const s = setup();
    expect(await s.remote.info()).toMatchObject({
      hostName: 'Desk',
      needsUnlock: false,
      lockedVaults: [],
      newChat: { providers: ['claude', 'codex'], approvalMode: 'full_auto', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }] },
    });
  });

  it('offers New chat the models and efforts the desktop offers, starting on those set for new chats', async () => {
    const s = setup();
    s.defaults.value = readChatDefaults({ provider: 'codex', models: { claude: 'opus', codex: null }, efforts: { claude: { opus: 'high' } } });
    const { newChat } = await s.remote.info();
    expect(newChat).toEqual({ ...newChat, ...newChatModels(s.defaults.value) });
    expect(newChat.provider).toBe('codex');
    expect(newChat.models.claude).toMatchObject({ model: 'opus', effort: 'high' });
    expect(newChat.models.claude.rows.map((r) => r.value)).toEqual([null, 'opus', 'sonnet', 'haiku']);
  });

  it('starts a chat on the model and effort the phone picked, the provider’s Default included, over those set for new chats', async () => {
    const s = setup();
    s.defaults.value = readChatDefaults({ models: { claude: 'opus', codex: null }, efforts: { claude: { opus: 'high' } } });
    await s.remote.start({ provider: 'claude', model: 'sonnet', effort: 'max' }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('claude', { approvalMode: 'full_auto', model: 'sonnet', effort: 'max' });
    await s.remote.start({ provider: 'claude', model: null, effort: null }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('claude', { approvalMode: 'full_auto' });
    await expect(s.remote.start({ provider: 'codex', model: 'gpt-6-luna', effort: 'loud' }, 'go')).rejects.toThrow('That effort is not offered.');
  });

  it("shows a chat's model, effort, mode and reach as the desktop's message box does, and none for another account's chat", async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [{ type: 'approval_mode', mode: 'ask' }, said('hi'), { type: 'conversation', id: 't', model: 'gpt-6-luna' }, { type: 'effort', current: 'high' }]);
    await savedChat(s.saved, MINE, [said('hi'), { type: 'conversation', id: 't', model: 'gpt-6-luna' }, replied]);
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    const running = await s.remote.settings(RUNNING);
    expect(running).toMatchObject({ chatId: RUNNING, provider: 'codex', ended: false, busy: true, approvalMode: 'ask', button: { provider: 'Codex', model: 'gpt-6-luna', effort: 'High' } });
    expect(running.groups.map((g) => g.provider)).toEqual(['codex']);
    expect(running.reach.rows.map((r) => r.id)).toEqual(['lin-work', 'tv-clinic']);
    expect(await s.remote.settings(MINE)).toMatchObject({ ended: true, busy: false, effort: { disabled: true } });
    await expect(s.remote.settings(THEIRS)).rejects.toBeInstanceOf(RemoteChatNotFound);
  });

  it("changes a chat's model, effort, mode and reach through the desktop's own checks, and nothing of another account's chat", async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('hi')]);
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    await s.remote.change(RUNNING, { kind: 'model', model: 'opus' });
    expect(s.host.setModel).toHaveBeenCalledWith(RUNNING, 'opus');
    await s.remote.change(RUNNING, { kind: 'effort', effort: null });
    expect(s.host.setEffort).toHaveBeenCalledWith(RUNNING, null);
    await s.remote.change(RUNNING, { kind: 'approval_mode', mode: 'ask' });
    expect(s.host.setApprovalMode).toHaveBeenCalledWith(RUNNING, 'ask');
    expect(s.lastMode.value).toBe('ask');
    await s.remote.change(RUNNING, { kind: 'reach', reach: ['tv-clinic'] });
    expect(s.host.setReach).toHaveBeenCalledWith(RUNNING, { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] });
    await expect(s.remote.change(RUNNING, { kind: 'approval_mode', mode: 'yolo' })).rejects.toThrow('That is not an approval mode.');
    await expect(s.remote.change(RUNNING, { kind: 'effort', effort: 'loud' })).rejects.toThrow('That effort is not offered.');
    await expect(s.remote.change(RUNNING, { kind: 'reach', reach: ['locked-vault'] })).rejects.toThrow('That vault is not open.');
    await expect(s.remote.change(THEIRS, { kind: 'model', model: 'opus' })).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.host.setModel).toHaveBeenCalledTimes(1);
  });

  it('watches a chat: the events saved so far, then each one saved after, with its index and each picture named without its data', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('a'), said('b')]);
    const appending = s.saved.append(MINE, said('c'));
    const watch = await s.remote.watch(MINE);
    await appending;
    expect(watch.events).toEqual([said('a'), said('b'), said('c')]);
    const got: [number, unknown][] = [];
    void s.saved.append(MINE, said('d'));
    watch.listen((i, e) => got.push([i, e]));
    await s.saved.append(MINE, { type: 'tool_result', id: 't', output: 'o', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AA==' }] });
    await s.saved.append('9d2f3e45-0000-4a3c-9e55-2f0c1f6a7d10', said('other chat'));
    await s.saved.append(MINE, said('f'));
    expect(got).toEqual([[3, said('d')], [4, { type: 'tool_result', id: 't', output: 'o', isError: false, images: [{ kind: 'image', mediaType: 'image/png' }] }], [5, said('f')]]);
    watch.stop();
    expect(s.listening.count).toBe(0);
    await s.saved.append(MINE, said('e'));
    expect(got).toHaveLength(3);
  });

  it('never sends a phone that a chat was continued, saved or live, and the next event keeps its index', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('a'), { type: 'ended' }]);
    const recorder = chatRecorder({ store: () => s.saved, ownerId: () => 'user-1', scrub: () => null, now: () => 1 });
    const watch = await s.remote.watch(MINE);
    const got: [number, unknown][] = [];
    watch.listen((i, e) => got.push([i, e]));
    expect(recorder.record({ chatId: MINE, event: { type: 'continued' } })).toBe(1);
    expect(recorder.record({ chatId: MINE, event: said('b') })).toBe(2);
    expect((await s.remote.read(MINE, null, 10)).events).toEqual([said('a'), { type: 'ended' }, said('b')]);
    expect(got).toEqual([[2, said('b')]]);
    watch.stop();
  });

  it('sends every memory event to a watching phone, saved and live, as the memory contract vectors list them', async () => {
    const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '../../services/memory/__vectors__/events.json'), 'utf-8')) as { cases: { event: ChatEvent }[] };
    const events = vectors.cases.map((c) => c.event);
    const s = setup();
    await savedChat(s.saved, MINE, [said('a'), ...events]);
    const watch = await s.remote.watch(MINE);
    expect(watch.events).toEqual([said('a'), ...events]);
    const got: unknown[] = [];
    watch.listen((_i, e) => got.push(e));
    for (const e of events) await s.saved.append(MINE, e);
    expect(got).toEqual(events);
    watch.stop();
  });

  it('fetches one waiting question as the list shows it, and nothing for one answered or of a chat the account cannot see', async () => {
    const s = setup();
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    s.pending.push(question(), question({ request_id: 'q-3', chat: { id: THEIRS, name: 'not yours' } }), question({ request_id: 'q-4', chat: null }));
    const listed = (await s.remote.list()).needsYou[0];
    expect(await s.remote.question('q-1')).toEqual(listed);
    expect(JSON.stringify(await s.remote.question('q-1'))).not.toContain('hunter2');
    expect((await s.remote.question('q-4'))?.requestId).toBe('q-4');
    expect(await s.remote.question('q-3')).toBeNull();
    expect(await s.remote.question('q-gone')).toBeNull();
  });
});

const PHONE = { via: 'phone' as const, phone: 'Pocket', verified: false };

describe('answering a question from a paired phone', () => {
  const vault = { id: 'lin-work', name: 'Work' };
  const toolCall = { type: 'tool_call' as const, tool: 'terminal_execute', tool_class: 'act' as const, target: 'web-1', summary: 'uptime' };

  async function asking() {
    const queue = new ApprovalQueue();
    const s = setup({ queue });
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    const asked = queue.ask({ kind: 'normal', vault, agent_name: 'Claude', detail: toolCall, chat: { id: ASKING, name: 'Fix it' } });
    const [q] = queue.listPending();
    return { s, queue, asked, q, call: callTagOf(CALL_KEY, q) };
  }

  it('answers through the same queue as the desktop, and the asking agent gets the answer', async () => {
    const { s, asked, q, call } = await asking();
    expect(await s.remote.answer(q.request_id, call, { choice: 'once' }, PHONE)).toBe('accepted');
    await expect(asked).resolves.toEqual({ choice: 'once' });
    expect(s.answered).toEqual([[q.request_id, { choice: 'once' }, PHONE]]);
  });

  it('lets the first answer win: once answered at the desktop the phone is told, and the other way round', async () => {
    const first = await asking();
    expect(first.queue.answer(first.q.request_id, { choice: 'deny', note: null })).toBe('accepted');
    expect(await first.s.remote.answer(first.q.request_id, first.call, { choice: 'once' }, PHONE)).toBe('not_waiting');
    await expect(first.asked).resolves.toEqual({ choice: 'deny', note: null });

    const second = await asking();
    expect(await second.s.remote.answer(second.q.request_id, second.call, { choice: 'deny', note: 'not now' }, PHONE)).toBe('accepted');
    expect(second.queue.answer(second.q.request_id, { choice: 'once' })).toBe('not_waiting');
    expect(await second.s.remote.answer(second.q.request_id, second.call, { choice: 'once' }, PHONE)).toBe('not_waiting');
    await expect(second.asked).resolves.toEqual({ choice: 'deny', note: 'not now' });
  });

  it('refuses an answer bound to another call than the one waiting under that id, and leaves the question waiting', async () => {
    const { s, queue, q } = await asking();
    const other = callTagOf(CALL_KEY, { ...q, detail: { ...toolCall, summary: 'reboot' } });
    expect(await s.remote.answer(q.request_id, other, { choice: 'once' }, PHONE)).toBe('call_changed');
    expect(s.answered).toEqual([]);
    expect(queue.listPending().map((p) => p.request_id)).toEqual([q.request_id]);
  });

  it('refuses a choice the question does not offer, as the desktop does', async () => {
    const queue = new ApprovalQueue();
    const s = setup({ queue });
    void queue.ask({ kind: 'always_ask', vault, agent_name: null, detail: toolCall, chat: null });
    const [q] = queue.listPending();
    expect(await s.remote.answer(q.request_id, callTagOf(CALL_KEY, q), { choice: 'asset_in_chat' }, PHONE)).toBe('not_offered');
    expect(queue.listPending()).toHaveLength(1);
  });

  it('does not answer a question of a chat the account cannot see', async () => {
    const queue = new ApprovalQueue();
    const s = setup({ queue });
    await savedChat(s.saved, THEIRS, [said('another account')], 'user-2');
    void queue.ask({ kind: 'normal', vault, agent_name: 'Claude', detail: toolCall, chat: { id: THEIRS, name: 'theirs' } });
    const [q] = queue.listPending();
    expect(await s.remote.answer(q.request_id, callTagOf(CALL_KEY, q), { choice: 'once' }, PHONE)).toBe('not_waiting');
    expect(s.answered).toEqual([]);
    expect(queue.listPending()).toHaveLength(1);
  });
});

const shot = (data: string, mediaType = 'image/png') => ({ kind: 'image' as const, mediaType: mediaType as 'image/png', data });
const toolResult = (images: unknown[]): ChatEvent => ({ type: 'tool_result', id: 't1', output: 'took it', isError: false, images: images as never });

describe('stopping a reply from a paired phone', () => {
  it('stops the reply of an open chat of the account through the desktop path', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('one')]);
    await s.remote.stop(RUNNING);
    expect(s.host.interrupt).toHaveBeenCalledWith(RUNNING);
  });

  it('leaves a saved chat that is not open as it is, and does not touch a chat of another account', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('one'), replied]);
    await savedChat(s.saved, THEIRS, [said('one')], 'user-2');
    await s.remote.stop(MINE);
    await expect(s.remote.stop(THEIRS)).rejects.toBeInstanceOf(RemoteChatNotFound);
    await expect(s.remote.stop('not-a-chat')).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.host.interrupt).not.toHaveBeenCalled();
  });
});

describe('rewinding a chat from a paired phone', () => {
  it("shows what a rewind would change as the desktop's confirm step, scrubbed, naming only the sessions still open", async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('one')]);
    s.host.rewindPlan.mockResolvedValueOnce({
      text: 'deploy with hunter2',
      messages: 2,
      staysDone: [
        { id: 'k1', tool: 'terminal_execute', target: 'web-01', summary: 'echo hunter2', outcome: 'done' },
        { id: 'k2', tool: 'local_shell_create', target: null, summary: null, outcome: 'cut_off' },
      ],
      sessions: ['s1', 's-closed'],
    });
    expect(await s.remote.rewindPlan(RUNNING, 'm2')).toEqual({
      text: 'deploy with [secret]',
      messages: 2,
      staysDone: [
        { id: 'k1', tool: 'terminal_execute', target: 'web-01', summary: 'echo [secret]', outcome: 'done' },
        { id: 'k2', tool: 'local_shell_create', target: null, summary: null, outcome: 'cut_off' },
      ],
      sessions: [{ id: 's1', name: 'web-01 [secret]' }],
    });
    expect(s.host.rewindPlan).toHaveBeenCalledWith(RUNNING, 'm2');
    await expect(s.remote.rewindPlan(RUNNING, 'gone')).rejects.toThrow('That message is not in the chat any more.');
  });

  it('rewinds through the same path as the desktop, leaving the sessions open unless asked', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('one')]);
    await s.remote.rewind(RUNNING, 'm2', false);
    expect(s.host.rewind).toHaveBeenLastCalledWith(RUNNING, 'm2', { closeSessions: false });
    await s.remote.rewind(RUNNING, 'm1', true);
    expect(s.host.rewind).toHaveBeenLastCalledWith(RUNNING, 'm1', { closeSessions: true });
  });

  it('does not rewind, or plan a rewind of, a chat of another account', async () => {
    const s = setup();
    await savedChat(s.saved, THEIRS, [said('x')], 'user-2');
    await expect(s.remote.rewindPlan(THEIRS, 'm1')).rejects.toBeInstanceOf(RemoteChatNotFound);
    await expect(s.remote.rewind(THEIRS, 'm1', true)).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.host.rewindPlan).not.toHaveBeenCalled();
    expect(s.host.rewind).not.toHaveBeenCalled();
  });
});

describe('the pictures of a chat on a paired phone', () => {
  it('sends one saved picture on request, read now, or why it is gone', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('look'), toolResult([shot('AAAA'), { kind: 'removed', reason: 'gone' }])]);
    expect(await s.remote.picture(MINE, 1, 0)).toEqual(shot('AAAA'));
    expect(await s.remote.picture(MINE, 1, 1)).toEqual({ kind: 'removed', reason: 'gone' });
  });

  it('asks who a chat belongs to without reading the chat, for each request that needs no more of it', async () => {
    const memory = { undo: vi.fn(async () => {}), keep: vi.fn(async () => {}), declineOffer: vi.fn() };
    const s = setup({ extra: { memory } });
    await savedChat(s.saved, RUNNING, [said('running chat'), replied]);
    const r = s.remote;
    const readFile = vi.spyOn(fs, 'readFileSync');
    try {
      await r.send(RUNNING, 'hi');
      await r.stop(RUNNING);
      await r.mark(RUNNING, { pinned: true });
      await r.switchBack(RUNNING, 'part-1');
      await r.change(RUNNING, { kind: 'approval_mode', mode: 'ask' });
      await r.memoryUndo(RUNNING, 'n1');
      await r.memoryKeep(RUNNING, 'n2');
      await r.declineMemoryOffer(RUNNING, 'o1');
      await r.sessions(RUNNING);
      await r.rewind(RUNNING, 'm1', false);
      await expect(r.rewindPlan(RUNNING, 'm1')).rejects.toThrow();
      await expect(r.continue(RUNNING)).rejects.toThrow('already running');
      expect(readFile.mock.calls.filter(([file]) => String(file).endsWith('.chat'))).toEqual([]);
    } finally {
      readFile.mockRestore();
    }
  });

  it('opens no picture to show a chat, and only the one asked for', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('look'), toolResult([shot('AAAA'), shot('BBBB', 'image/jpeg')]), toolResult([shot('CCCC')])]);
    const readFile = vi.spyOn(fs, 'readFileSync');
    const opened = () => readFile.mock.calls.filter(([file]) => String(file).endsWith('.shot')).length;
    try {
      const names = [{ kind: 'image', mediaType: 'image/png' }, { kind: 'image', mediaType: 'image/jpeg' }];
      expect((await s.remote.read(MINE, null, 5)).events[1]).toMatchObject({ images: names });
      const watch = await s.remote.watch(MINE);
      expect(watch.events[1]).toMatchObject({ images: names });
      watch.stop();
      expect(opened()).toBe(0);
      expect(await s.remote.picture(MINE, 1, 1)).toEqual(shot('BBBB', 'image/jpeg'));
      expect(opened()).toBe(1);
    } finally {
      readFile.mockRestore();
    }
  });

  it('says a picture that is not in the chat is not there', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('look'), toolResult([shot('AAAA')])]);
    for (const [index, image] of [[0, 0], [1, 1], [2, 0]]) {
      await expect(s.remote.picture(MINE, index, image)).rejects.toThrow('That picture is not in the chat.');
    }
  });

  it('refuses a saved picture too large for a phone to take', async () => {
    const s = setup();
    const most = 'A'.repeat(12 * 1024 * 1024);
    await savedChat(s.saved, MINE, [toolResult([shot(`${most}AAAA`), shot(most)])]);
    await expect(s.remote.picture(MINE, 0, 0)).rejects.toThrow('That picture is too large to send to a phone.');
    expect((await s.remote.picture(MINE, 0, 1)).kind).toBe('image');
  });

  it('names each picture in what the phone reads or watches, as it is kept, and one that is not a picture as gone', async () => {
    const s = setup();
    const kept = toolResult([shot('AAAA', 'image/jpeg'), { kind: 'removed', reason: 'expired' }]);
    await savedChat(s.saved, MINE, [kept]);
    const names = [{ kind: 'image', mediaType: 'image/jpeg' }, { kind: 'removed', reason: 'expired' }];
    expect((await s.remote.read(MINE, null, 5)).events).toEqual([{ ...kept, images: names }]);
    const watch = await s.remote.watch(MINE);
    expect(watch.events).toEqual([{ ...kept, images: names }]);
    const got: unknown[] = [];
    watch.listen((_i, e) => got.push(e));
    await s.saved.append(MINE, toolResult([{ kind: 'image', mediaType: 'image/bmp', data: 'AAAA' }, 'not a picture']));
    expect(got).toEqual([{ ...toolResult([]), images: [{ kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'gone' }] }]);
    watch.stop();
  });

  it('never sends a picture of a chat of another account', async () => {
    const s = setup();
    await savedChat(s.saved, THEIRS, [toolResult([shot('AAAA')])], 'user-2');
    await expect(s.remote.picture(THEIRS, 0, 0)).rejects.toBeInstanceOf(RemoteChatNotFound);
  });

  it("lists the sessions the account's chat owns, and none of another account's chat", async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('x')]);
    await savedChat(s.saved, THEIRS, [said('x')], 'user-2');
    expect(await s.remote.sessions(MINE)).toEqual([{ sessionId: 's1', name: 'web-01', kind: 'screen' }]);
    expect(s.sessionPictures.owned).toHaveBeenCalledWith(MINE);
    await expect(s.remote.sessions(THEIRS)).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.sessionPictures.owned).toHaveBeenCalledTimes(1);
  });

  it("takes a session's picture from the session now", async () => {
    const s = setup();
    expect(await s.remote.sessionPicture(MINE, 's1', 640)).toEqual({ kind: 'text', lines: ['$ ls'] });
    expect(s.sessionPictures.take).toHaveBeenCalledWith(MINE, 's1', 640);
  });
});

describe('the host state a paired phone sees', () => {
  const locked: HostUnlockState = { needsUnlock: true, lockedVaults: [{ id: 'lin-home', name: 'Home' }] };

  it('tells the phone the host needs an unlock and which trusted vaults are locked', async () => {
    const s = setup();
    s.hostState.value = locked;
    expect(await s.remote.info()).toMatchObject({ hostName: 'Desk', needsUnlock: true, lockedVaults: [{ id: 'lin-home', name: 'Home' }] });
  });

  it('refuses a new chat while the host needs an unlock, and starts nothing', async () => {
    const s = setup();
    s.hostState.value = locked;
    const refused = s.remote.start({ provider: 'claude' }, 'go');
    await expect(refused).rejects.toBeInstanceOf(RemoteNeedsUnlock);
    await expect(refused).rejects.toThrow('This computer needs an unlock. Unlock its trusted vaults there to start a chat.');
    expect(s.host.start).not.toHaveBeenCalled();
    s.hostState.value = { needsUnlock: false, lockedVaults: [] };
    expect(await s.remote.start({ provider: 'claude' }, 'go')).toEqual({ chatId: 'new-chat' });
  });

  it('still takes a message to a chat while the host needs an unlock, as the desktop does', async () => {
    const s = setup();
    s.hostState.value = locked;
    await savedChat(s.saved, RUNNING, [said('one')]);
    await savedChat(s.saved, MINE, [said('a'), { type: 'conversation', id: 'thread-1', model: null }, replied]);
    await s.remote.send(RUNNING, 'two');
    expect(s.host.send).toHaveBeenCalledWith(RUNNING, 'two');
    await s.remote.send(MINE, 'carry on');
    expect(s.host.resume).toHaveBeenCalledWith(MINE, 'codex', { conversationId: 'thread-1', model: null }, expect.any(Array), 'carry on');
  });

  it('sums up the host for a phone with several hosts: its state and every question waiting, scrubbed, without listing chats', async () => {
    const s = setup();
    s.hostState.value = locked;
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    s.pending.push(question(), question({ request_id: 'q-3', chat: { id: THEIRS, name: 'not yours' } }), question({ request_id: 'q-4', chat: null }));
    const summary = await s.remote.summary();
    expect(summary).toEqual({ hostName: 'Desk', needsUnlock: true, lockedVaults: [{ id: 'lin-home', name: 'Home' }], needsYou: (await s.remote.list()).needsYou });
    expect(summary.needsYou.map((q) => q.requestId)).toEqual(['q-1', 'q-4']);
    expect(JSON.stringify(summary)).not.toContain('hunter2');
    expect(summary).not.toHaveProperty('chats');
  });

  it('reads no saved chat for the summary when only external agents ask', async () => {
    const s = setup();
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    s.pending.push(question({ request_id: 'q-4', chat: null }));
    const list = vi.spyOn(s.saved, 'list');
    expect((await s.remote.summary()).needsYou.map((q) => q.requestId)).toEqual(['q-4']);
    expect(list).not.toHaveBeenCalled();
  });
});

describe('what New chat on a paired phone is told', () => {
  it('names the modes with their hints, the examples, which providers cannot start yet, and whether memory is on', async () => {
    const providerBlocks = vi.fn(async (_recheck: boolean) => ({ claude: null, codex: { title: 'Codex is not signed in' } }));
    const s = setup({ extra: { providerBlocks, useMemory: () => false } });
    const { newChat } = await s.remote.info(true);
    expect(newChat.modes.map((m) => [m.value, m.label])).toEqual([['ask', 'Ask'], ['ask_for_changes', 'Ask for changes'], ['full_auto', 'Full auto']]);
    expect(newChat.modes[2].hint).toBe('Acts freely. Still asks before running a risky command, showing a secret, deleting an entry, or typing a secret somewhere else.');
    expect(newChat.examples).toEqual(['List my SSH hosts', 'Open a host and check its disk space', 'Find the login for my router']);
    expect(newChat.blocked).toEqual({ claude: null, codex: { title: 'Codex is not signed in' } });
    expect(newChat.memory).toBe('off_settings');
    expect(providerBlocks).toHaveBeenCalledWith(true);
  });

  it('says memory is on and blocks nothing where the host cannot check', async () => {
    const { newChat } = await setup().remote.info();
    expect(newChat.memory).toBe('on');
    expect(newChat.blocked).toEqual({ claude: null, codex: null });
  });

  it('starts a chat with memory off when the phone says so, as the desktop pill does', async () => {
    const s = setup();
    await s.remote.start({ provider: 'claude', memoryOff: true }, 'go');
    expect(s.host.start).toHaveBeenLastCalledWith('claude', { approvalMode: 'full_auto', memoryOff: true });
  });
});

describe('Full auto on a paired phone while it is locked', () => {
  it('is not offered, and a new chat or a chat set to it shows Ask for changes', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [{ type: 'approval_mode', mode: 'full_auto' }, said('hi')]);
    await savedChat(s.saved, MINE, [said('hi from before chats had modes')]);
    s.fullAuto.allowed = false;
    const { newChat } = await s.remote.info();
    expect([newChat.modes.map((m) => m.value), newChat.approvalMode]).toEqual([['ask', 'ask_for_changes'], 'ask_for_changes']);
    const settings = await s.remote.settings(RUNNING);
    expect([settings.modes.map((m) => m.value), settings.approvalMode]).toEqual([['ask', 'ask_for_changes'], 'ask_for_changes']);
    expect((await s.remote.settings(MINE)).approvalMode).toBeNull();
  });

  it('is refused for a chat, saying where to allow it, and stays out of the mode used last', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('hi')]);
    s.fullAuto.allowed = false;
    s.lastMode.value = 'ask';
    await expect(s.remote.change(RUNNING, { kind: 'approval_mode', mode: 'full_auto' })).rejects.toThrow('Full auto is locked. Allow it in Settings, Chats and agents.');
    expect(s.host.setApprovalMode).not.toHaveBeenCalled();
    expect(s.lastMode.value).toBe('ask');
  });
});

describe("a chat's header and paused banner on a paired phone", () => {
  const conversation: ChatEvent = { type: 'conversation', id: 'thread-1', model: null };

  it('reads Running, Needs you, Ended and Ready as the desktop header does, with the list title', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('running chat')]);
    await savedChat(s.saved, ASKING, [said('asking chat')]);
    await savedChat(s.saved, MINE, [said('done chat'), conversation, replied]);
    s.host.isOpen.mockImplementation((id: string) => id === RUNNING || id === ASKING);
    s.pending.push(question());
    expect(await s.remote.settings(RUNNING)).toMatchObject({ status: 'running', continuable: false, title: 'running chat', paused: null });
    expect(await s.remote.settings(ASKING)).toMatchObject({ status: 'needs_you', title: 'asking chat' });
    expect(await s.remote.settings(MINE)).toMatchObject({ status: 'ended', continuable: true, title: 'done chat', paused: null });
    s.host.isRunning.mockReturnValue(false);
    expect(await s.remote.settings(RUNNING)).toMatchObject({ status: 'ready' });
    expect((await s.remote.settings(MINE)).modes.map((m) => m.value)).toEqual(['ask', 'ask_for_changes', 'full_auto']);
  });

  it.each([
    ['archived', { type: 'ended' } as ChatEvent],
    ['stopped with an error', { type: 'ended', message: 'Codex stopped.' } as ChatEvent],
    ['paused by a vault lock', { type: 'paused', reason: 'vault_locked', vault: { id: 'lin-work', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] } as ChatEvent],
  ])('reads Ready once a chat that was %s is continued', async (_what, end) => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('done chat'), conversation, replied, end]);
    s.host.isRunning.mockReturnValue(false);
    expect((await s.remote.settings(MINE)).status).not.toBe('ready');
    s.host.isOpen.mockReturnValue(true);
    expect(await s.remote.settings(MINE)).toMatchObject({ status: 'ready', ended: false, continuable: false, paused: null });
  });

  it('gives a chat Conduit closed under the paused banner, in the desktop banner’s words', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('working'), conversation, { type: 'text_delta', text: 'half' }]);
    expect(await s.remote.settings(MINE)).toMatchObject({
      status: 'paused',
      continuable: true,
      paused: { title: 'Paused because Conduit closed', lines: ['Nothing restarts by itself.'], vault: null },
    });
  });

  it('names the vault a lock paused the chat for, and whether it is open again', async () => {
    const s = setup();
    const lock: ChatEvent = { type: 'paused', reason: 'vault_locked', vault: { id: 'lin-work', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] };
    await savedChat(s.saved, MINE, [said('working'), conversation, lock]);
    expect((await s.remote.settings(MINE)).paused).toEqual({
      title: 'Paused because Work was locked',
      lines: ['Work is open again.', 'Nothing restarts by itself.'],
      vault: { name: 'Work', open: true },
    });
    const other: ChatEvent = { ...lock, vault: { id: 'lin-home', name: 'Home', kind: 'personal', path: null } } as ChatEvent;
    await savedChat(s.saved, ASKING, [said('working'), conversation, other]);
    expect((await s.remote.settings(ASKING)).paused).toEqual({
      title: 'Paused because Home is locked',
      lines: ['Unlock Home to carry on.', 'Nothing restarts by itself.'],
      vault: { name: 'Home', open: false },
    });
  });

  it('tags memory off for this chat while it runs here, else off for every chat when Settings turns memory off', async () => {
    const s = setup({ extra: { useMemory: () => false } });
    await savedChat(s.saved, RUNNING, [{ type: 'memory_off' }, said('running chat')]);
    await savedChat(s.saved, MINE, [said('done'), replied]);
    expect((await s.remote.settings(RUNNING)).memory).toBe('off_chat');
    expect((await s.remote.settings(MINE)).memory).toBe('off_settings');
    expect((await setupWith(MINE)).memory).toBe('on');
  });
});

async function setupWith(chatId: string) {
  const s = setup();
  await savedChat(s.saved, chatId, [said('done'), replied]);
  return s.remote.settings(chatId);
}

describe('chat actions from a paired phone go through the desktop’s own functions', () => {
  it('continues a saved chat with no new message, as Continue does, and refuses one already running here', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('working'), { type: 'conversation', id: 'thread-1', model: null }, { type: 'text_delta', text: 'half' }]);
    await s.remote.continue(MINE);
    expect(s.host.resume).toHaveBeenCalledWith(MINE, 'codex', expect.objectContaining({ conversationId: 'thread-1' }), expect.any(Array), null);
    await savedChat(s.saved, RUNNING, [said('running')]);
    await expect(s.remote.continue(RUNNING)).rejects.toThrow('This chat is already running here. Send it a message instead.');
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    await expect(s.remote.continue(THEIRS)).rejects.toBeInstanceOf(RemoteChatNotFound);
  });

  it('names, pins and archives a chat of the account, scrubbing a name, and archiving puts away a running one', async () => {
    const marked = vi.fn();
    const s = setup({ extra: { marked } });
    await savedChat(s.saved, RUNNING, [said('running chat')]);
    await s.remote.mark(RUNNING, { name: 'Fix hunter2', pinned: true });
    let row = (await s.remote.list()).chats.find((c) => c.chatId === RUNNING)!;
    expect([row.title, row.pinned, row.archived]).toEqual(['Fix [secret]', true, false]);
    await s.remote.mark(RUNNING, { archived: true });
    row = (await s.remote.list()).chats.find((c) => c.chatId === RUNNING)!;
    expect(row.archived).toBe(true);
    expect(s.host.close).toHaveBeenCalledWith(RUNNING, 'archive');
    expect(marked.mock.calls).toEqual([[RUNNING], [RUNNING]]);
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    await expect(s.remote.mark(THEIRS, { pinned: true })).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(marked).toHaveBeenCalledTimes(2);
  });

  it('switches back to a hidden part of an open chat of the account, and nothing of another account', async () => {
    const s = setup();
    await savedChat(s.saved, RUNNING, [said('running chat')]);
    await s.remote.switchBack(RUNNING, 'part-1');
    expect(s.host.switchBack).toHaveBeenCalledWith(RUNNING, 'part-1');
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    await expect(s.remote.switchBack(THEIRS, 'part-1')).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(s.host.switchBack).toHaveBeenCalledTimes(1);
  });

  it("searches the account's chats as the desktop does, each hit with the words around the match", async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('Check the backups'), { type: 'text_delta', text: 'The nightly backups ran on web-1 without trouble.' }, replied]);
    await savedChat(s.saved, THEIRS, [said('backups of another account')], 'user-2');
    const hits = await s.remote.search('nightly');
    expect(hits).toEqual([{ chatId: MINE, snippet: expect.stringContaining('nightly backups') }]);
    expect(await s.remote.search('backups')).toEqual([{ chatId: MINE, snippet: null }]);
  });

  it('names the scheduled chat a run came from in its list row', async () => {
    const s = setup({ extra: { scheduleNames: () => new Map([['sched-1', 'Backup hunter2 check']]) } });
    await savedChat(s.saved, MINE, [{ type: 'scheduled_run', schedule_id: 'sched-1', due: 1 }, said('run')]);
    await savedChat(s.saved, RUNNING, [said('mine')]);
    const rows = Object.fromEntries((await s.remote.list()).chats.map((c) => [c.chatId, c.scheduleName]));
    expect(rows).toEqual({ [MINE]: 'Backup [secret] check', [RUNNING]: null });
    s.scrub.fn = () => {
      throw new Error('vault gone');
    };
    const held = (await s.remote.list()).chats.find((c) => c.chatId === MINE);
    expect(held?.scheduleName).toBeNull();
  });

  it('says which chats ended in an error, for a scheduled run\'s result', async () => {
    const s = setup();
    await savedChat(s.saved, MINE, [said('run'), { type: 'turn_ended', outcome: 'error', message: 'The provider stopped.' }]);
    await savedChat(s.saved, RUNNING, [said('mine'), replied]);
    const rows = Object.fromEntries((await s.remote.list()).chats.map((c) => [c.chatId, c.failed]));
    expect(rows).toEqual({ [MINE]: true, [RUNNING]: false });
  });

  it("answers a chat's memory notes and offer card through the desktop's answers, for the account's chats only", async () => {
    const memory = { undo: vi.fn(async () => {}), keep: vi.fn(async () => {}), declineOffer: vi.fn() };
    const s = setup({ extra: { memory } });
    await savedChat(s.saved, MINE, [said('mine')]);
    await savedChat(s.saved, THEIRS, [said('theirs')], 'user-2');
    await s.remote.memoryUndo(MINE, 'n1');
    await s.remote.memoryKeep(MINE, 'n2');
    await s.remote.declineMemoryOffer(MINE, 'o1');
    expect([memory.undo.mock.calls, memory.keep.mock.calls, memory.declineOffer.mock.calls]).toEqual([[[MINE, 'n1']], [[MINE, 'n2']], [[MINE, 'o1']]]);
    await expect(s.remote.memoryUndo(THEIRS, 'n1')).rejects.toBeInstanceOf(RemoteChatNotFound);
    await expect(s.remote.declineMemoryOffer(THEIRS, 'o1')).rejects.toBeInstanceOf(RemoteChatNotFound);
    expect(memory.undo).toHaveBeenCalledTimes(1);
    const none = setup();
    await savedChat(none.saved, MINE, [said('mine')]);
    await expect(none.remote.memoryUndo(MINE, 'n1')).rejects.toThrow('Memory cannot be changed from a phone on this computer.');
  });
});
