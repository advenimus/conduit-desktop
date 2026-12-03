// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { registerChatHandlers } = await import('../chats.js');

function setup() {
  const host = { start: vi.fn(() => 'chat-1'), send: vi.fn(async () => {}), close: vi.fn() };
  const ipc = new FakeIpc();
  registerChatHandlers({ host }, ipc);
  return { host, ipc };
}

describe('chat IPC', () => {
  it('starts a chat on the chosen provider and returns its id', async () => {
    const { host, ipc } = setup();
    expect(await ipc.invoke('chat_start', { provider: 'claude' })).toEqual({ chatId: 'chat-1' });
    expect(host.start).toHaveBeenCalledWith('claude');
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
});
