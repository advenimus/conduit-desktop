// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');

const OLDER = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const NEWER = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const OTHER = '9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10';
const PINNED = 'a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10';
const FRESH = 'b2c3d4e5-4444-4a3c-9e55-2f0c1f6a7d10';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3, 12);

function setup(opts: { usable?: boolean } = {}) {
  const host = {
    start: vi.fn(() => 'chat-1'),
    send: vi.fn(async () => {}),
    close: vi.fn(),
    setModel: vi.fn(async () => {}),
    setApprovalMode: vi.fn(),
    isOpen: vi.fn((id: string) => id === NEWER),
    isRunning: vi.fn((_id: string) => false),
  };
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chats-ipc-')), 'saved');
  let clock = 1000;
  const secureStore = fakeSecureStore();
  const saved = createSavedChats({ secureStore, storeUsable: async () => opts.usable ?? true, dir: () => dir, now: () => (clock += 1) });
  const viewer = { id: 'user-1' as string | null };
  const settings = { autoDeleteDays: 0 };
  const scrub = { fn: null as ((text: string) => string) | null };
  const removeWorkFolder = vi.fn();
  const lastMode = { value: undefined as unknown };
  const ipc = new FakeIpc();
  registerChatHandlers(
    {
      host,
      saved,
      viewerId: () => viewer.id,
      search: createChatSearch(saved),
      autoDeleteDays: () => settings.autoDeleteDays,
      scrub: () => scrub.fn,
      removeWorkFolder,
      now: () => NOW,
      lastApprovalMode: () => lastMode.value,
      rememberApprovalMode: (mode) => {
        lastMode.value = mode;
      },
    },
    ipc,
  );
  return { host, ipc, saved, viewer, dir, secureStore, settings, scrub, removeWorkFolder, lastMode };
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

  it('sends a message to a chat and closes it', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_send', { chatId: 'chat-1', text: 'hello' });
    await ipc.invoke('chat_close', { chatId: 'chat-1' });
    expect(host.send).toHaveBeenCalledWith('chat-1', 'hello');
    expect(host.close).toHaveBeenCalledWith('chat-1');
  });

  it('refuses requests that are not well formed', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'gemini' })).rejects.toThrow(/provider/);
    await expect(ipc.invoke('chat_send', { chatId: 'chat-1', text: '   ' })).rejects.toThrow(/message/);
    await expect(ipc.invoke('chat_send', { chatId: 7, text: 'x' })).rejects.toThrow(/chat/);
    await expect(ipc.invoke('chat_close', null)).rejects.toThrow(/chat/);
    expect(host.start).not.toHaveBeenCalled();
    expect(host.send).not.toHaveBeenCalled();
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
      { host, saved: restarted, viewerId: () => 'user-1', search: createChatSearch(restarted), autoDeleteDays: () => 0, scrub: () => null, removeWorkFolder: vi.fn(), now: () => NOW, lastApprovalMode: () => undefined, rememberApprovalMode: () => {} },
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

  it('changes the model of a chat', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_set_model', { chatId: 'chat-1', model: 'haiku' });
    expect(host.setModel).toHaveBeenCalledWith('chat-1', 'haiku');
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
    host.setApprovalMode.mockImplementation(() => {
      throw new Error('This chat is not open.');
    });
    await expect(ipc.invoke('chat_set_approval_mode', { chatId: 'chat-9', mode: 'full_auto' })).rejects.toThrow('This chat is not open.');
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
        { chatId: NEWER, provider: 'codex', title: 'newer', createdAt: 1, updatedAt: NOW - DAY, pinned: false, archived: false, live: true, running: true },
        { chatId: OLDER, provider: 'codex', title: 'older', createdAt: 1, updatedAt: NOW - 2 * DAY, pinned: true, archived: false, live: false, running: false },
      ],
    });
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

  it('archiving a chat that runs here ends it; unarchiving does not', async () => {
    const { ipc, saved, host } = setup();
    await savedChat(saved, NEWER, 'running one');
    await ipc.invoke('chat_mark', { chatId: NEWER, archived: true });
    expect(host.close).toHaveBeenCalledWith(NEWER);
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

  it('searches the chats of the signed-in account', async () => {
    const { ipc, saved } = setup();
    await savedChat(saved, OLDER, 'check the backups');
    await savedChat(saved, NEWER, 'move the printer');
    expect(await ipc.invoke('chat_search', { query: 'printer' })).toEqual({ chatIds: [NEWER] });
    await expect(ipc.invoke('chat_search', { query: 7 })).rejects.toThrow(/search/);
  });

  it('auto-deletes chats older than the chosen time when it lists them, keeping pinned and running ones', async () => {
    const { ipc, saved, dir, settings } = setup();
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
  });
});
