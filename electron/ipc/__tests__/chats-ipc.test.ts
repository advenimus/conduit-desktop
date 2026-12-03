// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { registerChatHandlers } = await import('../chats.js');

function setup() {
  const host = { start: vi.fn(() => 'chat-1'), send: vi.fn(async () => {}), close: vi.fn(), setModel: vi.fn(async () => {}) };
  const ipc = new FakeIpc();
  registerChatHandlers({ host }, ipc);
  return { host, ipc };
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
});
