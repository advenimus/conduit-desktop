/**
 * IPC for the trust dialog: an SSH or RDP connection the user opened waits here while the user decides
 * on a host key or certificate this device has not trusted yet.
 */

import { ipcMain, type BrowserWindow } from 'electron';
import { AppState } from '../services/state.js';
import type { TrustAnswer, TrustPromptManager } from '../services/host-trust/trust-prompts.js';
import type { IpcRegistrar } from './sync-errors.js';

export const TRUST_PROMPT_EVENT = 'host_trust:prompt';
export const TRUST_PROMPT_RESOLVED_EVENT = 'host_trust:resolved';

const ANSWERS: readonly TrustAnswer[] = ['once', 'always', 'cancel'];

type PromptWindow = Pick<BrowserWindow, 'isDestroyed' | 'isFocused' | 'flashFrame'> & {
  webContents: Pick<BrowserWindow['webContents'], 'send'>;
};

export interface HostTrustIpcDeps {
  prompts: TrustPromptManager;
  getMainWindow(): PromptWindow | null;
}

function defaultDeps(): HostTrustIpcDeps {
  const state = AppState.getInstance();
  return { prompts: state.hostTrustPrompts, getMainWindow: () => state.getMainWindow() };
}

export function registerHostTrustHandlers(deps: HostTrustIpcDeps = defaultDeps(), ipc: IpcRegistrar = ipcMain): void {
  const send = (channel: string, payload: unknown): boolean => {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed()) return false;
    win.webContents.send(channel, payload);
    return true;
  };

  deps.prompts.setNotifier({
    requested: (info) => {
      if (!send(TRUST_PROMPT_EVENT, info)) return false;
      const win = deps.getMainWindow();
      if (win && !win.isFocused()) win.flashFrame(true);
      return true;
    },
    resolved: (requestId, outcome) => {
      send(TRUST_PROMPT_RESOLVED_EVENT, { request_id: requestId, outcome });
    },
  });

  ipc.handle('host_trust_respond', async (_e, args: unknown) => {
    const { request_id: requestId, answer } = (args ?? {}) as { request_id?: unknown; answer?: unknown };
    if (typeof requestId !== 'string' || !ANSWERS.includes(answer as TrustAnswer)) {
      throw new Error('This is not an answer to the trust question');
    }
    if (!deps.prompts.answer(requestId, answer as TrustAnswer)) {
      throw new Error('This trust question already timed out or was answered');
    }
    return true;
  });

  // The renderer asks on mount, so a question asked before the dialog loaded is not lost.
  ipc.handle('host_trust_list_pending', async () => deps.prompts.listPending());
}
