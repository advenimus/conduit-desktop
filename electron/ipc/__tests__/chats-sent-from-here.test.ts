// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { messagesThrough } from './open-saved-fake.js';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';

function setup(sendFails = false) {
  const takeBack = vi.fn();
  const sentFromHere = vi.fn((_chatId: string) => takeBack);
  const host = {
    submit: vi.fn(async () => {
      if (sendFails) throw new Error('the chat is closed');
      return { outcome: 'sent' as const };
    }),
    resumeWith: vi.fn(async () => {}),
  };
  const saved = {
    read: vi.fn(async () => ({
      header: { chatId: CHAT, provider: 'claude', ownerId: null, createdAt: 1 },
      events: [{ type: 'conversation', id: 'c-1', model: null }, { type: 'turn_ended', outcome: 'done' }],
      skipped: 0,
    })),
    begin: vi.fn(),
  };
  const ipc = new FakeIpc();
  registerChatHandlers({ host: { ...host, ...messagesThrough(host) }, saved, viewerId: () => null, sentFromHere } as never, ipc);
  return { ipc, host, sentFromHere, takeBack };
}

describe('a message written from the chat pane', () => {
  it('tells the reply notices the chat was written to from this computer', async () => {
    const { ipc, host, sentFromHere, takeBack } = setup();
    await ipc.invoke('chat_send', { chatId: CHAT, text: 'hello' });
    expect(sentFromHere).toHaveBeenCalledWith(CHAT);
    expect(host.submit).toHaveBeenCalledWith(CHAT, 'hello');
    expect(takeBack).not.toHaveBeenCalled();
  });

  it('does the same when a saved chat is continued', async () => {
    const { ipc, sentFromHere } = setup();
    await ipc.invoke('chat_continue', { chatId: CHAT, text: 'carry on' });
    expect(sentFromHere).toHaveBeenCalledWith(CHAT);
  });

  it('takes it back when the message did not go', async () => {
    const { ipc, takeBack } = setup(true);
    await expect(ipc.invoke('chat_send', { chatId: CHAT, text: 'hello' })).rejects.toThrow('the chat is closed');
    expect(takeBack).toHaveBeenCalledOnce();
  });
});
