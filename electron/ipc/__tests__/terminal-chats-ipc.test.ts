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
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: false, live: false }]);
    expect(handlers.get('terminal_chats_list')!()).toEqual([{ sessionId: 'pty-1', working: false, live: false }]);

    activity.lastInputAt = Date.now();
    chats.touched('pty-1');
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: true, live: false }]);

    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, [{ sessionId: 'pty-1', working: false, live: false }]);
    chats.remove('pty-1');
    expect(send).toHaveBeenLastCalledWith(TERMINAL_CHATS_CHANGED_EVENT, []);
  });

  it('turns the spinner only while the program prints on its own: not for a keystroke, its echo or a quiet prompt', () => {
    const t0 = Date.now();
    const activity = { createdAt: t0, lastOutputAt: t0, lastInputAt: null as number | null };
    const work = () => send.mock.lastCall?.[1];
    chats.add('pty-2', 'claude', activity);
    // The start-up banner, before any input, is not work.
    chats.printed('pty-2');
    expect(work()).toEqual([{ sessionId: 'pty-2', working: false, live: false }]);

    // A keystroke and its echo: the chat counts as working for the quit warning and the phone, but nothing runs.
    activity.lastInputAt = Date.now();
    chats.touched('pty-2');
    vi.advanceTimersByTime(10);
    activity.lastOutputAt = Date.now();
    chats.printed('pty-2');
    expect(work()).toEqual([{ sessionId: 'pty-2', working: true, live: false }]);

    // The program answers: live while it keeps printing, quiet again 3 s after its last output.
    vi.advanceTimersByTime(1_000);
    activity.lastOutputAt = Date.now();
    chats.printed('pty-2');
    expect(work()).toEqual([{ sessionId: 'pty-2', working: true, live: true }]);
    vi.advanceTimersByTime(2_000);
    activity.lastOutputAt = Date.now();
    chats.printed('pty-2');
    vi.advanceTimersByTime(2_999);
    expect(work()).toEqual([{ sessionId: 'pty-2', working: true, live: true }]);
    vi.advanceTimersByTime(1);
    expect(work()).toEqual([{ sessionId: 'pty-2', working: true, live: false }]);
    chats.remove('pty-2');
  });
});
