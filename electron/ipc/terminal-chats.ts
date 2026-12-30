/**
 * Tells the window which terminal chats work now, so its chat list shows a running chat only while
 * the program in its terminal has input or output (TerminalChats), not for as long as it is open, and
 * turns its spinner only while the program prints.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { TerminalChatInfo } from '../services/terminal/terminal-chats.js';

export const TERMINAL_CHATS_CHANGED_EVENT = 'terminal-chats:changed';

export interface TerminalChatWork {
  /** The terminal chat's agent terminal. */
  readonly sessionId: string;
  readonly working: boolean;
  /** The program prints right now; false while a working chat sits quiet at its prompt. */
  readonly live: boolean;
}

export function terminalChatWork(chats: readonly TerminalChatInfo[]): TerminalChatWork[] {
  return chats.map((c) => ({ sessionId: c.id, working: c.active, live: c.live }));
}

export function registerTerminalChatHandlers(): void {
  const state = AppState.getInstance();
  state.terminalManager.onTerminalChatsChanged(() => {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(TERMINAL_CHATS_CHANGED_EVENT, terminalChatWork(state.terminalManager.terminalChats()));
  });
  ipcMain.handle('terminal_chats_list', () => terminalChatWork(state.terminalManager.terminalChats()));
}
