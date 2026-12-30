// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');

function setup() {
  const host = { start: vi.fn((_provider: string, _options: unknown) => 'chat-1') };
  const ipc = new FakeIpc();
  registerChatHandlers(
    {
      host,
      saved: {},
      viewerId: () => 'user-1',
      now: () => 1,
      fullAutoAllowed: () => true,
      lastApprovalMode: () => undefined,
      rememberApprovalMode: vi.fn(),
    } as unknown as Parameters<typeof registerChatHandlers>[0],
    ipc,
  );
  return { host, ipc };
}

const optionOf = (host: ReturnType<typeof setup>['host'], call: number) => (host.start.mock.calls[call][1] as { memoryOff?: unknown }).memoryOff;

describe("a new chat's \"Don't use memory\" choice over IPC", () => {
  it('is off unless the user chose it', async () => {
    const { host, ipc } = setup();
    await ipc.invoke('chat_start', { provider: 'claude' });
    await ipc.invoke('chat_start', { provider: 'claude', memoryOff: false });
    await ipc.invoke('chat_start', { provider: 'codex', memoryOff: true });
    expect([0, 1, 2].map((i) => optionOf(host, i))).toEqual([undefined, undefined, true]);
  });

  it('refuses anything but a yes or no', async () => {
    const { host, ipc } = setup();
    await expect(ipc.invoke('chat_start', { provider: 'claude', memoryOff: 'yes' })).rejects.toThrow('Say whether to start the chat with memory off.');
    expect(host.start).not.toHaveBeenCalled();
  });
});
