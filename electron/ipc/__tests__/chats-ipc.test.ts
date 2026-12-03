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

const OLDER = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const NEWER = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';

function setup(opts: { usable?: boolean } = {}) {
  const host = { start: vi.fn(() => 'chat-1'), send: vi.fn(async () => {}), close: vi.fn(), setModel: vi.fn(async () => {}), isOpen: vi.fn((id: string) => id === NEWER) };
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chats-ipc-')), 'saved');
  let clock = 1000;
  const secureStore = fakeSecureStore();
  const saved = createSavedChats({ secureStore, storeUsable: async () => opts.usable ?? true, dir: () => dir, now: () => (clock += 1) });
  const viewer = { id: 'user-1' as string | null };
  const ipc = new FakeIpc();
  registerChatHandlers({ host, saved, viewerId: () => viewer.id }, ipc);
  return { host, ipc, saved, viewer, dir, secureStore };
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
    expect(host.start).toHaveBeenCalledWith('claude', {});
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
    registerChatHandlers({ host, saved: createSavedChats({ secureStore, storeUsable: async () => true, dir: () => dir, now: () => 5 }), viewerId: () => 'user-1' }, ipc);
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
