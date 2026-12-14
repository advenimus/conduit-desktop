/**
 * IPC for the approval dialog. A question an agent's action raises waits in the approval queue until
 * the user answers it in the window; with no window open it keeps waiting for the next one.
 */

import { ipcMain, type BrowserWindow } from 'electron';
import { AppState } from '../services/state.js';
import { parseAnswer, WINDOW_ANSWER, type ApprovalQueue, type QuestionNotifier } from '../services/approval-queue.js';
import { clearSecretScrubber } from '../ipc-server/secret-guard.js';
import { onPersonalLocked } from './vault-events.js';
import type { IpcRegistrar } from './sync-errors.js';
import { outsideWindowNotices } from './tray.js';
import { remoteQuestionNotices } from '../services/remote/question-changes.js';
import { questionReceipt } from '../services/chats/question-receipts.js';
import type { ChatEvent } from '../services/chats/chat-events.js';

export const QUESTION_ASKED_EVENT = 'mcp:approval_request';
export const QUESTION_ANSWERED_EVENT = 'mcp:approval_resolved';

const LOCKED_NOTE = 'The vault locked.';

type QuestionWindow = Pick<BrowserWindow, 'isDestroyed' | 'isFocused' | 'flashFrame'> & {
  webContents: Pick<BrowserWindow['webContents'], 'send'>;
};

export interface ApprovalDeps {
  queue: ApprovalQueue;
  getMainWindow(): QuestionWindow | null;
  /** Personal vaults locked: their files (a personal question names its vault by file). */
  onLocked(listener: (paths: readonly string[]) => void): void;
  /** An open team vault locked or closed. */
  onTeamVaultClosed(listener: (vaultId: string) => void): void;
  clearScrubber(): void;
  /** Notices outside the window, such as desktop notifications; told of every question and answer, window or not. */
  outsideWindow?: QuestionNotifier;
  /** Adds an event to a chat open here (a receipt for a question that had no tool call row). */
  noteChat?: (chatId: string, event: ChatEvent) => void;
}

function defaultDeps(): ApprovalDeps {
  const state = AppState.getInstance();
  return {
    queue: state.approvalQueue,
    getMainWindow: () => state.getMainWindow(),
    onLocked: (listener) => { onPersonalLocked((e) => listener(e.paths)); },
    onTeamVaultClosed: (listener) => { state.teamVaultManager.onClosed(listener); },
    clearScrubber: clearSecretScrubber,
    noteChat: (chatId, event) => {
      if (state.chatHost.isOpen(chatId)) state.chatHost.note(chatId, event);
    },
    outsideWindow: {
      asked: (question) => {
        outsideWindowNotices.asked(question);
        remoteQuestionNotices.asked(question);
      },
      answered: (requestId, answer) => {
        outsideWindowNotices.answered(requestId, answer);
        remoteQuestionNotices.answered(requestId, answer);
      },
    },
  };
}

export function registerApprovalHandlers(deps: ApprovalDeps = defaultDeps(), ipc: IpcRegistrar = ipcMain): void {
  const { queue } = deps;

  const send = (channel: string, payload: unknown): void => {
    const win = deps.getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
    if (channel === QUESTION_ASKED_EVENT && !win.isFocused()) win.flashFrame(true);
  };

  queue.setNotifier({
    asked: (question) => {
      send(QUESTION_ASKED_EVENT, question);
      deps.outsideWindow?.asked(question);
    },
    answered: (requestId, answer, by, question) => {
      send(QUESTION_ANSWERED_EVENT, { request_id: requestId, answer });
      deps.outsideWindow?.answered(requestId, answer);
      const receipt = question && by ? questionReceipt(question, answer, by) : null;
      if (receipt) deps.noteChat?.(receipt.chatId, receipt.event);
    },
  });

  ipc.handle('approval_respond', async (_e, raw) => {
    const answer = parseAnswer(raw);
    const requestId = (raw as { request_id?: unknown } | null)?.request_id;
    if (!answer || typeof requestId !== 'string') throw new Error('This is not an answer to a question');
    const result = queue.answer(requestId, answer, WINDOW_ANSWER);
    if (result === 'not_waiting') throw new Error('This question was already answered');
    if (result === 'not_offered') throw new Error('That choice is not offered for this question');
    return true;
  });

  // The renderer asks on mount, so a question asked before the window loaded is not lost.
  ipc.handle('approval_list_pending', async () => queue.listPending());

  // A lock (personal or team) drops the scrubber's decrypted values and answers the questions about that vault with Deny.
  const vaultsClosed = (vaultIds: readonly string[]): void => {
    queue.denyFor(vaultIds, LOCKED_NOTE);
    deps.clearScrubber();
  };
  deps.onLocked((paths) => vaultsClosed(paths));
  deps.onTeamVaultClosed((vaultId) => vaultsClosed([vaultId]));
}
