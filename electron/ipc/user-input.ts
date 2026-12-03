/**
 * IPC channels that carry the user's own input into a session: keys, clicks, paste, and a web
 * page's navigation. While an agent drives the session they are refused here, in the main process,
 * whatever the window shows.
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { AppState } from '../services/state.js';

function refuseWhileAgentDrives(args: unknown): void {
  const sessionId = (args as { sessionId?: unknown } | null | undefined)?.sessionId;
  if (typeof sessionId !== 'string') return;
  const state = AppState.getInstance();
  const refusal = state.sessionDrivers.userInputRefusal(sessionId);
  if (refusal) throw new Error(refusal);
  state.chatSessionIdle.touched(sessionId);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each channel names its own argument shape
export function handleUserInput<A = any>(channel: string, handler: (event: IpcMainInvokeEvent, args: A) => unknown): void {
  ipcMain.handle(channel, (event, args: A) => {
    refuseWhileAgentDrives(args);
    return handler(event, args);
  });
}
