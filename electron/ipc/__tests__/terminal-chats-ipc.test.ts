// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalChats } from '../../services/terminal/terminal-chats.js';

const handlers = new Map<string, () => unknown>();
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: () => unknown) => handlers.set(channel, fn) } }));

const send = vi.fn();
const chats = new TerminalChats();
vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { send } }),
      terminalManager: { onTerminalChatsChanged: (l: () => void) => chats.onChange(l), terminalChats: () => chats.list() },
    }),
  },
}));

const { registerTerminalChatHandlers, TERMINAL_CHATS_CHANGED_EVENT } = await import('../terminal-chats.js');

beforeEach(() => {
  vi.useFakeTimers();
  handlers.clear();
  send.mockReset();
  registerTerminalChatHandlers();
});

describe('terminal chats in the window', () => {
  it('tells the window a terminal chat at its prompt is not working, and that it works once it has input', () => {
    const activity = { createdAt: Date.now(), lastOutputAt: Date.now(), lastInputAt: null as number | null };
    chats.add('pty-1', 'claude', activity);
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: false }]);
    expect(handlers.get('terminal_chats_list')!()).toEqual([{ sessionId: 'pty-1', working: false }]);

    activity.lastInputAt = Date.now();
    chats.touched('pty-1');
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: true }]);

    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: false }]);
    chats.remove('pty-1');
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, []);
  });
});
