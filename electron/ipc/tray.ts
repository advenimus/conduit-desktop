/**
 * Running from the tray: the tray icon counts the questions waiting, its menu lists the chats that
 * need the user or are working, how many vaults are open and what Quit stops, and a desktop
 * notification tells the user when an agent needs them while the window is closed or behind. The same
 * menu on macOS, Windows and Linux; tray-face.ts and tray-menu.ts hold what differs per system.
 */

import { app, ipcMain, Menu, nativeImage, Notification, type BrowserWindow, type Tray } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import { owningChat } from '../services/session-record.js';
import { NOTICE_ANSWER, type QuestionNotifier } from '../services/approval-queue.js';
import { questionNotices, type NoticeHandlers, type NoticeSpec } from '../services/tray/question-notices.js';
import { trayMenu, trayTitle } from '../services/tray/tray-menu.js';
import { trayFace, type TrayLike } from '../services/tray/tray-face.js';
import type { StartAtLogin } from '../services/tray/start-at-login.js';
import { trayStatus, type TrayInputs } from '../services/tray/tray-status.js';
import { needsYouBadge, type BadgeTarget } from '../services/tray/needs-you-badge.js';
import { WindowIntent, type WindowShows } from '../services/tray/window-intent.js';
import { unlockNotices } from '../services/tray/unlock-notices.js';
import { switchable } from '../services/tray/notice-switch.js';
import { replyNotices, type ReplyNotices } from '../services/tray/reply-notices.js';
import { appSavedChats, appSavedChatsTap, openVaultsScrub } from '../services/chats/app-saved-chats.js';
import { chatName } from '../services/chats/chat-name.js';
import { onChatListChanged } from '../services/chats/chat-list-changes.js';
import { chatTitleNow } from '../services/chats/chat-title-now.js';
import { maskSecrets } from '../services/secrets/inline-secrets.js';
import { readSettings } from './settings.js';
import type { UnlockWait, UnlockWaits } from '../services/scheduled/scheduler.js';

export const TRAY_SHOW_EVENT = 'tray:show';

const intent = new WindowIntent();
let notices: QuestionNotifier | null = null;
let replies: ReplyNotices | null = null;
let questionsChanged: (() => void) | null = null;

const waitingListeners = new Set<(waiting: number) => void>();

/** Told how many questions wait on the user each time that number or the tray's status changes. */
export function onWaitingChanged(listener: (waiting: number) => void): void {
  waitingListeners.add(listener);
}

/** What Quit would stop right now, in the tray's words; null when nothing runs. */
export function currentQuitLine(): string | null {
  return trayStatus(inputs(AppState.getInstance())).quit;
}

function systemBadgeTarget(): BadgeTarget {
  return {
    setDockText: (text) => app.dock?.setBadge(text),
    setLauncherCount: (count) => {
      app.setBadgeCount(count);
    },
    setTaskbarOverlay: (overlay) => {
      const win = AppState.getInstance().getMainWindow();
      if (!win || win.isDestroyed()) return;
      if (overlay === null) return win.setOverlayIcon(null, '');
      const { bitmap, description } = overlay;
      win.setOverlayIcon(nativeImage.createFromBitmap(bitmap.data, { width: bitmap.width, height: bitmap.height }), description);
    },
  };
}

let badge: ReturnType<typeof needsYouBadge> | null = null;

/** Draws the waiting count on a window made after the last change. */
export function reapplyNeedsYouBadge(): void {
  badge?.reapply();
}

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

/** Told by the chat IPC when the user writes to a chat from this computer; quiet until the tray runs. */
export const outsideWindowReplies = {
  sentFromHere: (chatId: string): (() => void) => replies?.sentFromHere(chatId) ?? (() => {}),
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
  platform: NodeJS.Platform;
  startAtLogin: StartAtLogin;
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

function showNoticeNow(spec: NoticeSpec, on: NoticeHandlers): { close(): void } {
  const notice = new Notification({ title: spec.title, body: spec.body, actions: spec.actions.map((text) => ({ type: 'button', text })) });
  notice.on('action', (details) => on.action(details.actionIndex));
  notice.on('click', () => on.click());
  notice.show();
  return { close: () => notice.close() };
}

/** Asks the tray to redraw, for a change made outside it (the Settings switch for Start at login). */
export function trayMayHaveChanged(): void {
  questionsChanged?.();
}

export function runFromTray({ tray, platform, startAtLogin, showMainWindow, picker }: TrayDeps): void {
  const state = AppState.getInstance();
  const face = trayFace(tray as TrayLike<Menu>, platform);

  const open = (shows: WindowShows): void => {
    intent.set(shows);
    app.dock?.show().catch(() => {});
    const win = showMainWindow();
    if (!win.webContents.isLoading()) win.webContents.send(TRAY_SHOW_EVENT);
  };

  badge ??= needsYouBadge(platform, systemBadgeTarget());
  let shown = '';
  const refresh = (): void => {
    const status = trayStatus(inputs(state));
    const loginOn = startAtLogin.isOn();
    const key = JSON.stringify([status, loginOn]);
    if (key === shown) return;
    shown = key;
    badge?.show(status.waiting);
    for (const listener of waitingListeners) listener(status.waiting);
    const menu = Menu.buildFromTemplate(trayMenu(status, loginOn, {
      open,
      showConduit: () => {
        app.dock?.show().catch(() => {});
        showMainWindow();
      },
      newChat: () => open({ kind: 'new_chat' }),
      picker,
      setStartAtLogin: (on) => {
        try {
          startAtLogin.set(on);
        } catch (err) {
          console.error('[tray] Start at login could not be changed', { name: err instanceof Error ? err.name : 'Error' });
        }
        // The menu ticked the box on click; rebuild it from what the system now says.
        shown = '';
        refresh();
      },
      quit: () => app.quit(),
    }, platform));
    face.show({
      title: trayTitle(status),
      toolTip: status.waiting > 0 ? `Conduit: ${status.waiting} waiting for you` : 'Conduit',
      menu,
    });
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
    const showNotice = switchable(showNoticeNow, () => readSettings().desktop_notifications);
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
    const saved = appSavedChats();
    replies = replyNotices({
      show: showNoticeNow,
      windowInFront,
      wants: (kind) => (kind === 'replied' ? readSettings().notify_agent_replied : readSettings().notify_agent_done),
      chatName: async (chatId) => {
        const { chats } = await saved.list(state.authService.getAuthState().user?.id ?? null);
        const chat = chats.find((c) => c.header.chatId === chatId);
        return chat ? chatTitleNow(chatId, chat.title ?? chatName(chat.header.provider, null)) : 'A chat';
      },
      goesOn: (chatId) => state.chatHost.goesOn(chatId),
      scheduleName: (scheduleId) => state.scheduledChats?.list().find((c) => c.id === scheduleId)?.name ?? null,
      clean: (text) => {
        const scrub = openVaultsScrub(state.openVaults);
        return scrub ? scrub(maskSecrets(text)) : maskSecrets(text);
      },
      open,
    });
    appSavedChatsTap().onSaved((chatId, event) => replies?.chatEvent(chatId, event));
    notices = questionNotices({
      show: showNotice,
      windowInFront,
      answer: (requestId, answer) => {
        state.approvalQueue.answer(requestId, answer, NOTICE_ANSWER);
      },
      open,
    });
  }
  questionsChanged = later;
  state.onChatWorkChanged(later);
  // A chat named or renamed shows by its new name in Needs you and Working now.
  onChatListChanged(later);
  state.openVaults.onChange(later);
  state.mcpConnections.onChange(later);
  refresh();
}
