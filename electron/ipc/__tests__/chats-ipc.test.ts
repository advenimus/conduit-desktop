// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSavedThrough } from './open-saved-fake.js';
import { ChatQueue } from '../../services/chats/chat-queue.js';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');

const OLDER = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const NEWER = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const OTHER = '9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10';
const PINNED = 'a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10';
const FRESH = 'b2c3d4e5-4444-4a3c-9e55-2f0c1f6a7d10';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3, 12);

function setup(opts: { usable?: boolean; fullAutoAllowed?: boolean; restartOf?: { dir: string; secureStore: ReturnType<typeof fakeSecureStore> } } = {}) {
  const host = {
    start: vi.fn((_provider: string, _options: unknown) => 'chat-1'),
    send: vi.fn(async () => {}),
    interrupt: vi.fn(async (_chatId: string) => {}),
    close: vi.fn(),
    setModel: vi.fn(async () => {}),
    setEffort: vi.fn(async () => {}),
    setApprovalMode: vi.fn(async (_chatId: string, _mode: string) => {}),
    setReach: vi.fn(async () => {}),
    isOpen: vi.fn((id: string) => id === NEWER),
    isContinuing: vi.fn(() => false),
    begun: vi.fn(() => true),
    isRunning: vi.fn((_id: string) => false),
    rewindPlan: vi.fn(async (_chatId: string, messageId: string) => (messageId === 'msg-2' ? { text: 'two', messages: 1, staysDone: [], sessions: ['s-1'] } : null)),
    rewind: vi.fn(async () => {}),
    submit: vi.fn(async (_chatId: string, _text: string) => ({ outcome: 'sent' as const })),
    sendNow: vi.fn(async () => ({ outcome: 'sent' as const })),
    resumeWith: vi.fn(async (_chatId: string, _provider: string, _point: unknown, _saved: readonly unknown[], _words: unknown) => ({ outcome: 'sent' as const })),
    queue: new ChatQueue(),
    switchBack: vi.fn(async () => {}),
    resume: vi.fn(async (_chatId: string, _provider: string, _point: { conversationId: string; model: string | null }, _saved?: readonly unknown[], _ownWords?: string | null) => {}),
  };
  const chatHost = { ...host, openSaved: openSavedThrough(host) };
  const dir = opts.restartOf?.dir ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chats-ipc-')), 'saved');
  let clock = 1000;
  const secureStore = opts.restartOf?.secureStore ?? fakeSecureStore();
  const saved = createSavedChats({ secureStore, storeUsable: async () => opts.usable ?? true, dir: () => dir, now: () => (clock += 1) });
  const viewer = { id: 'user-1' as string | null };
  const settings = { autoDeleteDays: 0 };
  const scrub = { fn: null as ((text: string) => string) | null };
  const removeWorkFolder = vi.fn();
  const sessions = { end: vi.fn(async (_chatId: string, _close: boolean) => {}) };
  const lastMode = { value: undefined as unknown };
  const listChanged = vi.fn();
  const recorder = chatRecorder({ store: () => saved, ownerId: () => viewer.id, scrub: () => scrub.fn, now: () => NOW });
  const ipc = new FakeIpc();
  registerChatHandlers(
    {
      host: chatHost,
      saved,
      recorder,
      viewerId: () => viewer.id,
      search: createChatSearch(saved),
      autoDeleteDays: () => settings.autoDeleteDays,
      scrub: () => scrub.fn,
      removeWorkFolder,
      now: () => NOW,
      fullAutoAllowed: () => opts.fullAutoAllowed ?? true,
      lastApprovalMode: () => lastMode.value,
      rememberApprovalMode: (mode) => {
        lastMode.value = mode;
      },
      sessions,
      listChanged,
    },
    ipc,
  );
  return { host, ipc, saved, viewer, dir, secureStore, settings, scrub, removeWorkFolder, sessions, lastMode, listChanged, recorder };
}

async function savedChat(saved: ReturnType<typeof setup>['saved'], chatId: string, text: string, ownerId: string | null = 'user-1') {
  saved.begin({ chatId, provider: 'codex', ownerId, createdAt: 1 });
  await saved.append(chatId, { type: 'user_message', text });
  await saved.append(chatId, { type: 'turn_ended', outcome: 'done' });
}

describe('chat IPC', () => {
  it('starts a chat on the chosen provider and returns its id', async () => {
    const { host, ipc } = setup();
    expect(await ipc.invoke('chat_start', { provider: 'claude' })).toEqual({ chatId: 'chat-1' });
    expect(host.start).toHaveBeenCalledWith('claude', { approvalMode: 'ask_for_changes' });
  });

  it('says what a rewind changes, rewinds with the sessions kept open unless asked, and switches back', async () => {
    const { host, ipc } = setup();
    expect(await ipc.invoke('chat_rewind_plan', { chatId: 'chat-1', messageId: 'msg-2' })).toEqual({ text: 'two', messages: 1, staysDone: [], sessions: ['s-1'] });
    await expect(ipc.invoke('chat_rewind_plan', { chatId: 'chat-1', messageId: 'msg-9' })).rejects.toThrow('That message is not in the chat any more.');
    await ipc.invoke('chat_rewind', { chatId: 'chat-1', messageId: 'msg-2' });
    await ipc.invoke('chat_rewind', { chatId: 'chat-1', messageId: 'msg-2', closeSessions: true });
    expect(host.rewind.mock.calls).toEqual([['chat-1', 'msg-2', { closeSessions: false }], ['chat-1', 'msg-2', { closeSessions: true }]]);
    await ipc.invoke('chat_switch_back', { chatId: 'chat-1', part: 'part-1' });
    expect(host.switchBack).toHaveBeenCalledWith('chat-1', 'part-1');
  });

  it('refuses a rewind that names no message or part, or says yes or no to closing sessions in another way', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_rewind', { chatId: 'chat-1' })).rejects.toThrow('No message was named.');
    await expect(ipc.invoke('chat_rewind', { chatId: 'chat-1', messageId: 'msg-2', closeSessions: 'yes' })).rejects.toThrow('Say whether to close the sessions.');
    await expect(ipc.invoke('chat_switch_back', { chatId: 'chat-1', part: '' })).rejects.toThrow('No hidden part was named.');
    expect(host.rewind).not.toHaveBeenCalled();
    expect(host.switchBack).not.toHaveBeenCalled();
  });

  it('sends a message to a chat and closes it', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_send', { chatId: 'chat-1', text: 'hello' });
    await ipc.invoke('chat_close', { chatId: 'chat-1' });
    expect(host.submit).toHaveBeenCalledWith('chat-1', 'hello');
    expect(host.close).toHaveBeenCalledWith('chat-1');
  });

  it('stops the reply of a chat, naming the chat', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_interrupt', { chatId: 'chat-1' });
    expect(host.interrupt).toHaveBeenCalledWith('chat-1');
    await expect(ipc.invoke('chat_interrupt', {})).rejects.toThrow(/chat/);
    expect(host.interrupt).toHaveBeenCalledTimes(1);
  });

  it('refuses requests that are not well formed', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'gemini' })).rejects.toThrow(/provider/);
    await expect(ipc.invoke('chat_send', { chatId: 'chat-1', text: '   ' })).rejects.toThrow(/message/);
    await expect(ipc.invoke('chat_send', { chatId: 7, text: 'x' })).rejects.toThrow(/chat/);
    await expect(ipc.invoke('chat_close', null)).rejects.toThrow(/chat/);
    expect(host.start).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
    expect(host.submit).not.toHaveBeenCalled();
    expect(host.close).not.toHaveBeenCalled();
  });

  it('opens the newest saved chat of the signed-in account, and says whether it is still running here', async () => {
    const { ipc, saved, dir } = setup();
    await savedChat(saved, OLDER, 'older');
    await savedChat(saved, NEWER, 'newer');
    fs.utimesSync(path.join(dir, `${OLDER}.chat`), new Date(1000), new Date(1000));
    fs.utimesSync(path.join(dir, `${NEWER}.chat`), new Date(2000), new Date(2000));
    expect(await ipc.invoke('chat_saved_latest')).toEqual({
      status: 'saved',
      damaged: 0,
      chat: {
        chatId: NEWER,
        provider: 'codex',
        events: [{ type: 'user_message', text: 'newer' }, { type: 'turn_ended', outcome: 'done' }],
        skipped: 0,
        live: true,
        seq: 0,
      },
    });
    fs.utimesSync(path.join(dir, `${OLDER}.chat`), new Date(3000), new Date(3000));
    expect(await ipc.invoke('chat_saved_latest')).toMatchObject({ chat: { chatId: OLDER, live: false } });
  });

  it("never opens another account's chat", async () => {
    const { ipc, saved, viewer } = setup();
    await savedChat(saved, OLDER, 'mine');
    viewer.id = 'user-2';
    expect(await ipc.invoke('chat_saved_latest')).toEqual({ status: 'saved', damaged: 0, chat: null });
    viewer.id = null;
    expect(await ipc.invoke('chat_saved_latest')).toEqual({ status: 'saved', damaged: 0, chat: null });
  });

  it('says when chats cannot be saved on this computer', async () => {
    const { ipc } = setup({ usable: false });
    expect(await ipc.invoke('chat_saved_latest')).toEqual({ status: 'not_saved', damaged: 0, chat: null });
  });

  it('starts over when the saved chats cannot be read', async () => {
    const { host, saved, dir, secureStore } = setup();
    await savedChat(saved, OLDER, 'lost');
    secureStore.decryptFails = true;
    const ipc = new FakeIpc();
    const restarted = createSavedChats({ secureStore, storeUsable: async () => true, dir: () => dir, now: () => 5 });
    registerChatHandlers(
      { host: { ...host, openSaved: openSavedThrough(host) }, saved: restarted, viewerId: () => 'user-1', search: createChatSearch(restarted), autoDeleteDays: () => 0, scrub: () => null, removeWorkFolder: vi.fn(), now: () => NOW, fullAutoAllowed: () => true, lastApprovalMode: () => undefined, rememberApprovalMode: () => {} },
      ipc,
    );
    expect(await ipc.invoke('chat_saved_latest')).toMatchObject({ status: 'unreadable', chat: null });
    secureStore.decryptFails = false;
    await ipc.invoke('chat_saved_start_over');
    expect(await ipc.invoke('chat_saved_latest')).toEqual({ status: 'saved', damaged: 0, chat: null });
    expect(fs.existsSync(path.join(dir, `${OLDER}.chat`))).toBe(false);
  });

  it('starts a chat on a chosen model and with a context, checked field by field', async () => {
    const { host, ipc } = setup();
    const context = { kind: 'asset', asset: { id: 'e-1', name: 'nas-01', type: 'ssh', host: '10.0.0.5' }, vault: { id: 'v-1', name: 'Personal' } };
    await ipc.invoke('chat_start', { provider: 'codex', model: 'gpt-6-luna', context });
    expect(host.start).toHaveBeenCalledWith('codex', {
      model: 'gpt-6-luna',
      context: { kind: 'asset', asset: { id: 'e-1', name: 'nas-01', type: 'ssh' }, vault: { id: 'v-1', name: 'Personal' } },
      approvalMode: 'ask_for_changes',
    });
  });

  it('refuses a context that carries a summary of another chat: a chat keeps its provider', async () => {
    const { host, ipc } = setup();
    const context = { kind: 'carry_over', from: 'codex', summary: 'User: Check the backups' };
    await expect(ipc.invoke('chat_start', { provider: 'claude', context })).rejects.toThrow('The chat context is not one Conduit knows.');
    expect(host.start).not.toHaveBeenCalled();
  });

  it('changes the model of a chat', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_set_model', { chatId: 'chat-1', model: 'haiku' });
    expect(host.setModel).toHaveBeenCalledWith('chat-1', 'haiku');
  });

  it('starts a chat at a chosen effort, and with none when none is named', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_start', { provider: 'claude', effort: 'xhigh' });
    await ipc.invoke('chat_start', { provider: 'claude', effort: null });
    await ipc.invoke('chat_start', { provider: 'codex', model: 'gpt-6-luna', effort: 'max' });
    expect(host.start.mock.calls.map(([provider, options]) => [provider, (options as { effort?: string }).effort])).toEqual([
      ['claude', 'xhigh'],
      ['claude', undefined],
      ['codex', 'max'],
    ]);
  });

  it('changes the effort of a chat, or back to the default with null', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_set_effort', { chatId: 'chat-1', effort: 'low' });
    await ipc.invoke('chat_set_effort', { chatId: 'chat-1', effort: null });
    expect(host.setEffort.mock.calls).toEqual([['chat-1', 'low'], ['chat-1', null]]);
  });

  it.each(['', 'ultra', 'HIGH', 7, {}, ['low']])('refuses the effort %j', async (effort) => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'claude', effort })).rejects.toThrow('That effort is not offered.');
    await expect(ipc.invoke('chat_set_effort', { chatId: 'chat-1', effort })).rejects.toThrow('That effort is not offered.');
    expect(host.start).not.toHaveBeenCalled();
    expect(host.setEffort).not.toHaveBeenCalled();
  });

  it('refuses a change that names no effort, and a start whose model cannot take the effort', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_set_effort', { chatId: 'chat-1' })).rejects.toThrow('Name an effort, or null for the default.');
    expect(host.setEffort).not.toHaveBeenCalled();
    await expect(ipc.invoke('chat_start', { provider: 'claude', model: 'opus', effort: 'ultra' })).rejects.toThrow('That effort is not offered.');
  });

  it('refuses a model or context that is not well formed', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'claude', model: 7 })).rejects.toThrow(/model/);
    await expect(ipc.invoke('chat_start', { provider: 'claude', model: 'x'.repeat(200) })).rejects.toThrow(/model/);
    await expect(ipc.invoke('chat_start', { provider: 'claude', context: { kind: 'note' } })).rejects.toThrow(/context/);
    await expect(ipc.invoke('chat_set_model', { chatId: 'chat-1', model: '' })).rejects.toThrow(/model/);
    expect(host.start).not.toHaveBeenCalled();
    expect(host.setModel).not.toHaveBeenCalled();
  });

  it('counts and deletes the signed-in account\'s saved screenshots', async () => {
    const { ipc, saved, viewer } = setup();
    const shot = { type: 'tool_result' as const, id: 't1', output: '', isError: false, images: [{ kind: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA' }] };
    await savedChat(saved, OLDER, 'mine');
    await saved.append(OLDER, shot);
    await savedChat(saved, NEWER, 'theirs', 'user-2');
    await saved.append(NEWER, shot);
    expect(await ipc.invoke('chat_screenshots_count')).toEqual({ count: 1 });
    expect(await ipc.invoke('chat_screenshots_delete')).toEqual({ deleted: 1 });
    expect(await ipc.invoke('chat_screenshots_count')).toEqual({ count: 0 });
    viewer.id = 'user-2';
    expect(await ipc.invoke('chat_screenshots_count')).toEqual({ count: 1 });
  });
});

describe('the approval mode of chats over IPC', () => {
  it('starts a new chat in Ask for changes before any chat picked a mode', async () => {
    const { ipc } = setup();
    expect(await ipc.invoke('chat_approval_mode_last')).toEqual({ mode: 'ask_for_changes' });
  });

  it('starts a chat in the mode picked, which becomes the mode used last, Full auto included', async () => {
    const { host, ipc, lastMode } = setup();
    await ipc.invoke('chat_start', { provider: 'claude', approvalMode: 'full_auto' });
    expect(host.start).toHaveBeenCalledWith('claude', { approvalMode: 'full_auto' });
    expect(lastMode.value).toBe('full_auto');
    expect(await ipc.invoke('chat_approval_mode_last')).toEqual({ mode: 'full_auto' });
  });

  it('starts a chat with no mode named in the mode used last', async () => {
    const { host, ipc, lastMode } = setup();
    lastMode.value = 'ask';
    await ipc.invoke('chat_start', { provider: 'codex' });
    expect(host.start).toHaveBeenCalledWith('codex', { approvalMode: 'ask' });
  });

  it('starts in Ask when the mode used last is not one this build knows', async () => {
    const { host, ipc, lastMode } = setup();
    lastMode.value = 'yolo';
    await ipc.invoke('chat_start', { provider: 'claude' });
    expect(host.start).toHaveBeenCalledWith('claude', { approvalMode: 'ask' });
  });

  it("changes an open chat's mode, which becomes the mode used last", async () => {
    const { host, ipc, lastMode } = setup();
    await ipc.invoke('chat_set_approval_mode', { chatId: 'chat-1', mode: 'ask' });
    expect(host.setApprovalMode).toHaveBeenCalledWith('chat-1', 'ask');
    expect(lastMode.value).toBe('ask');
  });

  it('keeps the mode used last when the change is refused', async () => {
    const { host, ipc, lastMode } = setup();
    host.setApprovalMode.mockRejectedValue(new Error('This chat is not open.'));
    await expect(ipc.invoke('chat_set_approval_mode', { chatId: 'chat-9', mode: 'full_auto' })).rejects.toThrow('This chat is not open.');
    expect(lastMode.value).toBeUndefined();
  });

  it('refuses Full auto while it is locked without opening a quiet chat again for it', async () => {
    const { host, ipc, lastMode } = setup({ fullAutoAllowed: false });
    await expect(ipc.invoke('chat_set_approval_mode', { chatId: 'chat-1', mode: 'full_auto' })).rejects.toThrow('Full auto is locked. Allow it in Settings, Chats and agents.');
    expect(host.setApprovalMode).not.toHaveBeenCalled();
    expect(lastMode.value).toBeUndefined();
  });

  it('refuses a mode that is not one', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'claude', approvalMode: 'yolo' })).rejects.toThrow(/approval mode/);
    await expect(ipc.invoke('chat_set_approval_mode', { chatId: 'chat-1', mode: 'yolo' })).rejects.toThrow(/approval mode/);
    await expect(ipc.invoke('chat_set_approval_mode', { chatId: 'chat-1' })).rejects.toThrow(/approval mode/);
    expect(host.start).not.toHaveBeenCalled();
    expect(host.setApprovalMode).not.toHaveBeenCalled();
  });
});

const ageFile = (dir: string, chatId: string, at: number) => fs.utimesSync(path.join(dir, `${chatId}.chat`), new Date(at), new Date(at));

describe('the chat list over IPC', () => {
  it("lists the signed-in account's chats newest first, with how each is marked and whether it runs here", async () => {
    const { ipc, saved, dir, host } = setup();
    await savedChat(saved, OLDER, 'older');
    await savedChat(saved, NEWER, 'newer');
    await savedChat(saved, OTHER, 'not mine', 'user-2');
    ageFile(dir, OLDER, NOW - 2 * DAY);
    ageFile(dir, NEWER, NOW - DAY);
    await saved.mark(OLDER, 'user-1', { pinned: true });
    host.isRunning.mockImplementation((id: string) => id === NEWER);
    expect(await ipc.invoke('chat_list')).toEqual({
      status: 'saved',
      damaged: 0,
      chats: [
        { chatId: NEWER, provider: 'codex', title: 'newer', autoTitled: false, createdAt: 1, updatedAt: NOW - DAY, pinned: false, archived: false, live: true, running: true, paused: false, failed: false, scheduleId: null, ranLate: false },
        { chatId: OLDER, provider: 'codex', title: 'older', autoTitled: false, createdAt: 1, updatedAt: NOW - 2 * DAY, pinned: true, archived: false, live: false, running: false, paused: false, failed: false, scheduleId: null, ranLate: false },
      ],
    });
  });

  it('lists a run of a scheduled chat with the scheduled chat it belongs to', async () => {
    const { ipc, saved } = setup();
    const schedule = 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11';
    saved.begin({ chatId: OLDER, provider: 'claude', ownerId: 'user-1', createdAt: 1 });
    await saved.append(OLDER, { type: 'scheduled_run', schedule_id: schedule, due: 1 });
    await saved.append(OLDER, { type: 'user_message', text: 'check the backups' });
    await savedChat(saved, NEWER, 'by hand');
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ chatId: string; scheduleId: string | null }> };
    expect(Object.fromEntries(chats.map((c) => [c.chatId, c.scheduleId]))).toEqual({ [OLDER]: schedule, [NEWER]: null });
  });

  it('lists whether a chat ended its last reply in an error', async () => {
    const { ipc, saved } = setup();
    saved.begin({ chatId: OLDER, provider: 'claude', ownerId: 'user-1', createdAt: 1 });
    await saved.append(OLDER, { type: 'user_message', text: 'check the backups' });
    await saved.append(OLDER, { type: 'turn_ended', outcome: 'error', message: 'Claude Code is not signed in.' });
    await savedChat(saved, NEWER, 'by hand');
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ chatId: string; failed: boolean }> };
    expect(Object.fromEntries(chats.map((c) => [c.chatId, c.failed]))).toEqual({ [OLDER]: true, [NEWER]: false });
  });

  it('lists whether a run of a scheduled chat ran late', async () => {
    const { ipc, saved } = setup();
    const schedule = 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11';
    for (const [id, late] of [[OLDER, true], [NEWER, false]] as const) {
      saved.begin({ chatId: id, provider: 'claude', ownerId: 'user-1', createdAt: 1 });
      await saved.append(id, { type: 'scheduled_run', schedule_id: schedule, due: 1, ...(late ? { late: true as const } : {}) });
      await saved.append(id, { type: 'user_message', text: 'check the backups' });
    }
    await savedChat(saved, FRESH, 'by hand');
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ chatId: string; ranLate: boolean }> };
    expect(Object.fromEntries(chats.map((c) => [c.chatId, c.ranLate]))).toEqual({ [OLDER]: true, [NEWER]: false, [FRESH]: false });
  });

  it('lists a chat that was working when Conduit closed as paused, and carries on nothing until Continue', async () => {
    const { ipc, saved, host } = setup();
    for (const id of [OLDER, NEWER]) {
      saved.begin({ chatId: id, provider: 'claude', ownerId: 'user-1', createdAt: 1 });
      await saved.append(id, { type: 'conversation', id: 'session-1', model: null });
      await saved.append(id, { type: 'user_message', text: 'set up the VPN' });
      await saved.append(id, { type: 'text_delta', text: 'Filling in the settings.' });
    }
    await savedChat(saved, FRESH, 'done');
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ chatId: string; paused: boolean }> };
    expect(Object.fromEntries(chats.map((c) => [c.chatId, c.paused]))).toEqual({ [OLDER]: true, [NEWER]: false, [FRESH]: false });
    await ipc.invoke('chat_saved_read', { chatId: OLDER });
    await ipc.invoke('chat_saved_latest');
    expect(host.resume).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
    expect(host.submit).not.toHaveBeenCalled();
  });

  it('opens any chat of the signed-in account, and none of another', async () => {
    const { ipc, saved } = setup();
    await savedChat(saved, OLDER, 'older');
    await savedChat(saved, OTHER, 'not mine', 'user-2');
    expect(await ipc.invoke('chat_saved_read', { chatId: OLDER })).toMatchObject({
      chat: { chatId: OLDER, provider: 'codex', events: [{ type: 'user_message', text: 'older' }, { type: 'turn_ended', outcome: 'done' }], skipped: 0, live: false },
    });
    expect(await ipc.invoke('chat_saved_read', { chatId: OTHER })).toEqual({ chat: null });
  });

  it('opens a chat running here with the reply text still streaming, and says the number of the last event it holds', async () => {
    const { ipc, recorder } = setup();
    recorder.started(NEWER, 'claude');
    const events = [
      { type: 'user_message', text: 'check the backups' },
      { type: 'text_delta', text: 'All four ' },
      { type: 'text_delta', text: 'passed' },
    ] as const;
    for (const event of events) recorder.record({ chatId: NEWER, event });
    const read = ipc.invoke('chat_saved_read', { chatId: NEWER });
    // Recorded once the read was asked for: newer than the read, so not in it.
    recorder.record({ chatId: NEWER, event: { type: 'text_delta', text: ' last night.' } });
    recorder.record({ chatId: NEWER, event: { type: 'turn_ended', outcome: 'done' } });
    expect(await read).toEqual({
      chat: {
        chatId: NEWER,
        provider: 'claude',
        events: [{ type: 'user_message', text: 'check the backups' }, { type: 'text_delta', text: 'All four passed' }],
        skipped: 0,
        live: true,
        seq: 3,
      },
    });
    expect(await ipc.invoke('chat_saved_latest')).toMatchObject({ chat: { chatId: NEWER, seq: 5, events: [{}, { text: 'All four passed last night.' }, { type: 'turn_ended' }] } });
  });

  it('opens a chat running here when chats cannot be saved on this computer, from what is kept until quit', async () => {
    const { ipc, recorder } = setup({ usable: false });
    recorder.started(NEWER, 'claude');
    recorder.record({ chatId: NEWER, event: { type: 'user_message', text: 'check the backups' } });
    recorder.record({ chatId: NEWER, event: { type: 'text_delta', text: 'Checking' } });
    expect(await ipc.invoke('chat_saved_read', { chatId: NEWER })).toMatchObject({
      chat: { chatId: NEWER, live: true, seq: 2, events: [{ type: 'user_message', text: 'check the backups' }, { type: 'text_delta', text: 'Checking' }] },
    });
    expect(await ipc.invoke('chat_saved_latest')).toMatchObject({ status: 'not_saved', chat: { chatId: NEWER } });
  });

  it('pins, archives and names a chat; the name is scrubbed of secrets and checked', async () => {
    const { ipc, saved, scrub } = setup();
    await savedChat(saved, OLDER, 'older');
    scrub.fn = (text) => text.replaceAll('hunter2', '[secret]');
    expect(await ipc.invoke('chat_mark', { chatId: OLDER, pinned: true })).toEqual({ pinned: true, archived: false, name: null });
    expect(await ipc.invoke('chat_mark', { chatId: OLDER, name: '  Reset hunter2 on nas  ' })).toEqual({ pinned: true, archived: false, name: 'Reset [secret] on nas' });
    expect(await ipc.invoke('chat_mark', { chatId: OLDER, name: '' })).toEqual({ pinned: true, archived: false, name: null });
    await expect(ipc.invoke('chat_mark', { chatId: OLDER, name: 'x'.repeat(81) })).rejects.toThrow(/name/);
    await expect(ipc.invoke('chat_mark', { chatId: OLDER, pinned: 'yes' })).rejects.toThrow(/pin/);
    await expect(ipc.invoke('chat_mark', { chatId: OLDER, archived: 1 })).rejects.toThrow(/archive/);
    await expect(ipc.invoke('chat_mark', { chatId: OTHER, pinned: true })).rejects.toThrow(/not found/);
  });

  it('tells paired phones the list changed once a mark is saved, and not when it was refused', async () => {
    const { ipc, saved, listChanged } = setup();
    await savedChat(saved, OLDER, 'older');
    await ipc.invoke('chat_mark', { chatId: OLDER, name: 'Renamed here' });
    expect(listChanged).toHaveBeenCalledTimes(1);
    await expect(ipc.invoke('chat_mark', { chatId: OTHER, pinned: true })).rejects.toThrow(/not found/);
    expect(listChanged).toHaveBeenCalledTimes(1);
  });

  it('lists a chat by the name made from its first message, and says the title was made', async () => {
    const { ipc, saved } = setup();
    await savedChat(saved, OLDER, 'older');
    await saved.nameAutomatically(OLDER, 'Made name');
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ title: string; autoTitled: boolean }> };
    expect(chats.map((c) => [c.title, c.autoTitled])).toEqual([['Made name', true]]);
  });

  it('archiving a chat that runs here ends it; unarchiving does not', async () => {
    const { ipc, saved, host } = setup();
    await savedChat(saved, NEWER, 'running one');
    await ipc.invoke('chat_mark', { chatId: NEWER, archived: true });
    expect(host.close).toHaveBeenCalledWith(NEWER, 'archive');
    host.close.mockClear();
    await ipc.invoke('chat_mark', { chatId: NEWER, archived: false });
    await ipc.invoke('chat_mark', { chatId: NEWER, pinned: true });
    expect(host.close).not.toHaveBeenCalled();
  });

  it("deletes a chat: ends it if it runs, removes its saved file and its folder, and never another account's", async () => {
    const { ipc, saved, dir, host, removeWorkFolder, viewer } = setup();
    await savedChat(saved, NEWER, 'to delete');
    viewer.id = 'user-2';
    await expect(ipc.invoke('chat_delete', { chatId: NEWER })).rejects.toThrow(/not found/);
    expect(fs.existsSync(path.join(dir, `${NEWER}.chat`))).toBe(true);
    expect(host.close).not.toHaveBeenCalled();
    viewer.id = 'user-1';
    await ipc.invoke('chat_delete', { chatId: NEWER });
    expect(host.close).toHaveBeenCalledWith(NEWER);
    expect(removeWorkFolder).toHaveBeenCalledWith(NEWER);
    expect(fs.existsSync(path.join(dir, `${NEWER}.chat`))).toBe(false);
    expect((await ipc.invoke('chat_list')) as { chats: unknown[] }).toMatchObject({ chats: [] });
  });

  it('deletes a chat without reading it', async () => {
    const { ipc, saved } = setup();
    await savedChat(saved, NEWER, 'to delete');
    const readFile = vi.spyOn(fs, 'readFileSync');
    try {
      await ipc.invoke('chat_delete', { chatId: NEWER });
      expect(readFile.mock.calls.filter(([file]) => String(file).endsWith('.chat'))).toEqual([]);
    } finally {
      readFile.mockRestore();
    }
  });

  it('deleting a chat by hand or by age takes its screenshots with it', async () => {
    const { ipc, saved, dir, settings } = setup();
    const shot = { type: 'tool_result' as const, id: 't1', output: '', isError: false, images: [{ kind: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA' }] };
    const shotsOf = (id: string) => fs.readdirSync(dir).filter((n) => n.startsWith(`${id}.`) && n.endsWith('.shot'));
    for (const id of [OLDER, FRESH]) {
      await savedChat(saved, id, 'look');
      await saved.append(id, shot);
    }
    await ipc.invoke('chat_delete', { chatId: FRESH });
    expect(shotsOf(FRESH)).toEqual([]);
    expect(shotsOf(OLDER)).toHaveLength(1);
    ageFile(dir, OLDER, NOW - 31 * DAY);
    settings.autoDeleteDays = 30;
    await ipc.invoke('chat_list');
    expect(fs.existsSync(path.join(dir, `${OLDER}.chat`))).toBe(false);
    expect(shotsOf(OLDER)).toEqual([]);
  });

  it('deleting a chat by hand or by age leaves nothing of it with the recorder', async () => {
    const { ipc, saved, dir, settings, recorder } = setup();
    for (const id of [OLDER, FRESH, PINNED]) {
      await savedChat(saved, id, 'look');
      recorder.record({ chatId: id, event: { type: 'text_delta', text: 'half a reply' } });
    }
    await ipc.invoke('chat_delete', { chatId: FRESH });
    ageFile(dir, OLDER, NOW - 31 * DAY);
    settings.autoDeleteDays = 30;
    await ipc.invoke('chat_list');
    for (const id of [OLDER, FRESH]) expect(recorder.unsaved(id)).toEqual({ seq: 0, streaming: null });
    expect(recorder.unsaved(PINNED)).toEqual({ seq: 1, streaming: { type: 'text_delta', text: 'half a reply' } });
  });

  it('searches the chats of the signed-in account', async () => {
    const { ipc, saved } = setup();
    await savedChat(saved, OLDER, 'check the backups');
    await savedChat(saved, NEWER, 'move the printer');
    expect(await ipc.invoke('chat_search', { query: 'printer' })).toMatchObject({ chatIds: [NEWER] });
    await expect(ipc.invoke('chat_search', { query: 7 })).rejects.toThrow(/search/);
  });

  it('auto-deletes chats older than the chosen time when it lists them, keeping pinned and running ones', async () => {
    const { ipc, saved, dir, settings, removeWorkFolder } = setup();
    await savedChat(saved, OLDER, 'old');
    await savedChat(saved, NEWER, 'old but running');
    await savedChat(saved, PINNED, 'old but pinned');
    await savedChat(saved, FRESH, 'fresh');
    for (const id of [OLDER, NEWER, PINNED]) ageFile(dir, id, NOW - 31 * DAY);
    ageFile(dir, FRESH, NOW - 29 * DAY);
    await saved.mark(PINNED, 'user-1', { pinned: true });
    expect(((await ipc.invoke('chat_list')) as { chats: unknown[] }).chats).toHaveLength(4);
    settings.autoDeleteDays = 30;
    const { chats } = (await ipc.invoke('chat_list')) as { chats: Array<{ chatId: string }> };
    expect(chats.map((c) => c.chatId).sort()).toEqual([NEWER, PINNED, FRESH].sort());
    expect(fs.existsSync(path.join(dir, `${OLDER}.chat`))).toBe(false);
    expect(removeWorkFolder.mock.calls).toEqual([[OLDER]]);
  });
});

describe('continuing a saved chat over IPC', () => {
  async function savedCodexChat() {
    const before = setup();
    before.saved.begin({ chatId: OLDER, provider: 'codex', ownerId: 'user-1', createdAt: 1 });
    await before.saved.append(OLDER, { type: 'approval_mode', mode: 'full_auto' });
    await before.saved.append(OLDER, { type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' });
    await before.saved.append(OLDER, { type: 'user_message', text: 'check the backups' });
    await before.saved.append(OLDER, { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' });
    return setup({ restartOf: { dir: before.dir, secureStore: before.secureStore } });
  }

  it('after a restart, opens the chat on its saved conversation, and what it says next is saved with it', async () => {
    const { ipc, host, saved } = await savedCodexChat();
    host.resume.mockImplementation(async (chatId) => {
      await saved.append(chatId, { type: 'user_message', text: 'and the logs' });
    });
    await ipc.invoke('chat_continue', { chatId: OLDER });
    expect(host.resume).toHaveBeenCalledWith(
      OLDER,
      'codex',
      { conversationId: 'thread-1', model: 'gpt-6-luna' },
      [
        { type: 'approval_mode', mode: 'full_auto' },
        { type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' },
        { type: 'user_message', text: 'check the backups' },
        { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' },
      ],
      null,
    );
    const chat = await saved.read(OLDER, 'user-1');
    expect(chat?.header.ownerId).toBe('user-1');
    expect(chat?.events.filter((e) => e.type === 'user_message')).toEqual([
      { type: 'user_message', text: 'check the backups' },
      { type: 'user_message', text: 'and the logs' },
    ]);
  });

  it('does not resume if the account changed while loading the saved chat', async () => {
    const { ipc, host, saved, viewer } = await savedCodexChat();
    const read = saved.read;
    vi.spyOn(saved, 'read').mockImplementationOnce(async (...args) => {
      const chat = await read(...args);
      viewer.id = 'user-2';
      return chat;
    });
    await expect(ipc.invoke('chat_continue', { chatId: OLDER })).rejects.toThrow('This chat was not found.');
    expect(host.resume).not.toHaveBeenCalled();
  });

  it('does not resume an incomplete transcript whose permission changes cannot be recovered', async () => {
    const { ipc, host, dir } = await savedCodexChat();
    fs.appendFileSync(path.join(dir, OLDER + '.chat'), 'unreadable event\n');
    await expect(ipc.invoke('chat_continue', { chatId: OLDER })).rejects.toThrow('could not be read');
    expect(host.resume).not.toHaveBeenCalled();
  });

  it("never continues another account's chat, or a chat with no conversation to continue", async () => {
    const { ipc, host, saved, viewer } = await savedCodexChat();
    viewer.id = 'user-2';
    await expect(ipc.invoke('chat_continue', { chatId: OLDER })).rejects.toThrow('This chat was not found.');
    viewer.id = 'user-1';
    await savedChat(saved, NEWER, 'never named a conversation');
    await expect(ipc.invoke('chat_continue', { chatId: NEWER })).rejects.toThrow('This chat cannot continue. Start a new chat to carry on.');
    await expect(ipc.invoke('chat_continue', { chatId: 7 })).rejects.toThrow(/chat/);
    expect(host.resume).not.toHaveBeenCalled();
  });

  it('carries the words the user typed into a paused chat along with Continue, checked like any message', async () => {
    const { ipc, host } = await savedCodexChat();
    await ipc.invoke('chat_continue', { chatId: OLDER, text: 'Use port 51820.' });
    expect(host.resumeWith.mock.calls[0][4]).toEqual({ message: 'Use port 51820.' });
    await expect(ipc.invoke('chat_continue', { chatId: OLDER, text: '   ' })).rejects.toThrow('The message is empty.');
    await expect(ipc.invoke('chat_continue', { chatId: OLDER, text: 7 })).rejects.toThrow('The message is empty.');
    expect(host.resumeWith).toHaveBeenCalledTimes(1);
    expect(host.resume).not.toHaveBeenCalled();
  });

  it('passes on why the provider would not continue', async () => {
    const { ipc, host } = await savedCodexChat();
    host.resume.mockRejectedValue(new Error('Codex did not take Conduit\'s settings for this chat, so the chat did not continue: the chat may change files ("workspaceWrite").'));
    await expect(ipc.invoke('chat_continue', { chatId: OLDER })).rejects.toThrow(/so the chat did not continue/);
  });
});

describe("a chat's sessions when the chat is put away", () => {
  it('close when the chat is archived or deleted, unless the user keeps them open', async () => {
    const { ipc, saved, sessions } = setup();
    await savedChat(saved, OLDER, 'older');
    await savedChat(saved, NEWER, 'newer');
    await ipc.invoke('chat_mark', { chatId: OLDER, archived: true });
    await ipc.invoke('chat_mark', { chatId: NEWER, archived: true, closeSessions: false });
    await ipc.invoke('chat_delete', { chatId: NEWER });
    await ipc.invoke('chat_delete', { chatId: OLDER, closeSessions: false });
    expect(sessions.end.mock.calls).toEqual([[OLDER, true], [NEWER, false], [NEWER, true], [OLDER, false]]);
  });

  it('are left alone by pinning, naming and unarchiving', async () => {
    const { ipc, saved, sessions } = setup();
    await savedChat(saved, OLDER, 'older');
    await ipc.invoke('chat_mark', { chatId: OLDER, pinned: true, name: 'x' });
    await ipc.invoke('chat_mark', { chatId: OLDER, archived: false });
    expect(sessions.end).not.toHaveBeenCalled();
  });

  it('refuses a close choice that is not yes or no, before changing anything', async () => {
    const { ipc, saved, sessions } = setup();
    await savedChat(saved, OLDER, 'older');
    await expect(ipc.invoke('chat_delete', { chatId: OLDER, closeSessions: 'yes' })).rejects.toThrow(/sessions/);
    await expect(ipc.invoke('chat_mark', { chatId: OLDER, archived: true, closeSessions: 1 })).rejects.toThrow(/sessions/);
    expect(sessions.end).not.toHaveBeenCalled();
    expect(await saved.read(OLDER, 'user-1')).not.toBeNull();
  });
});
