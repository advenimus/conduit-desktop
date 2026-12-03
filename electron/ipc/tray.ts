/**
 * Running from the tray on macOS: the tray icon counts the questions waiting, its menu lists the
 * chats that need the user or are working, how many vaults are open and what Quit stops, and a
 * desktop notification tells the user when an agent needs them while the window is closed or behind.
 * Other platforms keep their plain tray menu.
 */

import { app, ipcMain, Menu, Notification, type BrowserWindow, type Tray } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import { owningChat } from '../services/session-record.js';
import type { QuestionNotifier } from '../services/approval-queue.js';
import { questionNotices, type NoticeHandlers, type NoticeSpec } from '../services/tray/question-notices.js';
import { trayMenu, trayTitle } from '../services/tray/tray-menu.js';
import { trayStatus, type TrayInputs } from '../services/tray/tray-status.js';
import { WindowIntent, type WindowShows } from '../services/tray/window-intent.js';
import { unlockNotices } from '../services/tray/unlock-notices.js';
import type { UnlockWait, UnlockWaits } from '../services/scheduled/scheduler.js';

export const TRAY_SHOW_EVENT = 'tray:show';

const intent = new WindowIntent();
let notices: QuestionNotifier | null = null;
let questionsChanged: (() => void) | null = null;

/** Told of every question and answer by the approval IPC; quiet until the tray runs. */
export const outsideWindowNotices: QuestionNotifier = {
  asked: (question) => {
    notices?.asked(question);
    questionsChanged?.();
  },
  answered: (requestId, answer) => {
    notices?.answered(requestId, answer);
    questionsChanged?.();
  },
};

let unlockWaits: UnlockWaits | null = null;
/** The runs waiting for an unlock now, kept so a wait the scheduler saw before the tray ran is still told. */
const waitingOnUnlock = new Map<string, UnlockWait>();

/** Told by the scheduler when a due run waits for an unlock and when it stops; quiet until the tray runs. */
export const outsideWindowUnlockWaits: UnlockWaits = {
  waits: (wait) => {
    waitingOnUnlock.set(wait.scheduleId, wait);
    unlockWaits?.waits(wait);
  },
  done: (scheduleId) => {
    waitingOnUnlock.delete(scheduleId);
    unlockWaits?.done(scheduleId);
  },
};

/** The window takes what the tray or a notification asked it to show once it has loaded. */
export function registerTrayHandlers(): void {
  ipcMain.handle('tray_take_intent', () => intent.take());
}

export interface TrayDeps {
  tray: Tray;
  showMainWindow(): BrowserWindow;
  picker(): void;
}

function inputs(state: AppState): TrayInputs {
  return {
    questions: state.approvalQueue.listPending(),
    workingChats: state.chatHost.workingChats(),
    sessions: [...state.mcpConnections.values()].map((record) => ({ chatId: owningChat(record)?.id ?? null })),
    vaults: state.openVaults.list().map((open) => ({ usable: isUsable(open) })),
    terminalChats: state.terminalManager.countSessions().agents,
  };
}

function showNotice(spec: NoticeSpec, on: NoticeHandlers): { close(): void } {
  const notice = new Notification({ title: spec.title, body: spec.body, actions: spec.actions.map((text) => ({ type: 'button', text })) });
  notice.on('action', (details) => on.action(details.actionIndex));
  notice.on('click', () => on.click());
  notice.show();
  return { close: () => notice.close() };
}

export function runFromTray({ tray, showMainWindow, picker }: TrayDeps): void {
  const state = AppState.getInstance();

  const open = (shows: WindowShows): void => {
    intent.set(shows);
    app.dock?.show().catch(() => {});
    const win = showMainWindow();
    if (!win.webContents.isLoading()) win.webContents.send(TRAY_SHOW_EVENT);
  };

  let shown = '';
  const refresh = (): void => {
    const status = trayStatus(inputs(state));
    const startAtLogin = app.getLoginItemSettings().openAtLogin;
    const key = JSON.stringify([status, startAtLogin]);
    if (key === shown) return;
    shown = key;
    tray.setTitle(trayTitle(status));
    tray.setToolTip(status.waiting > 0 ? `Conduit: ${status.waiting} waiting for you` : 'Conduit');
    tray.setContextMenu(Menu.buildFromTemplate(trayMenu(status, startAtLogin, {
      open,
      showConduit: () => {
        app.dock?.show().catch(() => {});
        showMainWindow();
      },
      newChat: () => open({ kind: 'new_chat' }),
      picker,
      setStartAtLogin: (on) => {
        app.setLoginItemSettings({ openAtLogin: on });
        refresh();
      },
      quit: () => app.quit(),
    })));
  };

  let queued = false;
  const later = (): void => {
    if (queued) return;
    queued = true;
    setImmediate(() => {
      queued = false;
      refresh();
    });
  };

  if (Notification.isSupported()) {
    const windowInFront = () => {
      const win = state.getMainWindow();
      return !!win && win.isVisible() && win.isFocused();
    };
    unlockWaits = unlockNotices({
      show: showNotice,
      windowInFront,
      showWindow: () => {
        app.dock?.show().catch(() => {});
        showMainWindow();
      },
    });
    for (const wait of waitingOnUnlock.values()) unlockWaits.waits(wait);
    notices = questionNotices({
      show: showNotice,
      windowInFront,
      answer: (requestId, answer) => {
        state.approvalQueue.answer(requestId, answer);
      },
      open,
    });
  }
  questionsChanged = later;
  state.onChatWorkChanged(later);
  state.openVaults.onChange(later);
  state.mcpConnections.onChange(later);
  refresh();
}
