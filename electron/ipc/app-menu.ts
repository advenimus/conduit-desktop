/**
 * The application menu, kept in step with what it shows: vaults open and unlocked, whether anyone is
 * signed in, the sessions the user opened, the questions waiting, the panes the window shows and a
 * downloaded update. The window reports its panes; main reads the rest and builds the menu again only
 * when one of them changed.
 */

import { app, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import { appMenuTemplate, INITIAL_MENU_STATE, type AppMenuState } from '../services/menu/app-menu.js';
import { onWaitingChanged } from './tray.js';

export const MENU_REPORT_CHANNEL = 'menu_report';

export interface AppMenuDeps {
  readonly mac: boolean;
  readonly send: (action: string) => void;
  readonly openHelp: () => void;
  readonly devViewItems: () => MenuItemConstructorOptions[];
  readonly updateVersion: () => string | null;
}

export interface AppMenu {
  /** Builds the menu again if anything it shows changed. */
  refresh(): void;
}

type PaneReport = Pick<AppMenuState, 'chatsShown' | 'vaultsShown'>;

function parsePaneReport(report: unknown): PaneReport | null {
  const r = report as Partial<Record<keyof PaneReport, unknown>> | null;
  if (typeof r?.chatsShown !== 'boolean' || typeof r.vaultsShown !== 'boolean') return null;
  return { chatsShown: r.chatsShown, vaultsShown: r.vaultsShown };
}

function readState(panes: PaneReport, updateVersion: string | null): AppMenuState {
  const state = AppState.getInstance();
  const open = state.openVaults.list();
  return {
    ...INITIAL_MENU_STATE,
    ...panes,
    updateVersion,
    openVaults: open.length,
    usableVaults: open.filter(isUsable).length,
    signedIn: state.authService.getAuthState().user !== null,
    mySessions: [...state.mcpConnections.values()].filter((r) => r.origin.openedBy.kind === 'manual').length,
    needsYou: state.approvalQueue.listPending().length,
  };
}

export function startAppMenu(deps: AppMenuDeps): AppMenu {
  const state = AppState.getInstance();
  let panes: PaneReport = { chatsShown: INITIAL_MENU_STATE.chatsShown, vaultsShown: INITIAL_MENU_STATE.vaultsShown };
  let built = '';

  const refresh = (): void => {
    const current = readState(panes, deps.updateVersion());
    const key = JSON.stringify(current);
    if (key === built) return;
    built = key;
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        appMenuTemplate({
          mac: deps.mac,
          appName: app.name,
          state: current,
          send: deps.send,
          openHelp: deps.openHelp,
          devViewItems: deps.devViewItems(),
        }),
      ),
    );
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

  ipcMain.on(MENU_REPORT_CHANNEL, (_event, report: unknown) => {
    const next = parsePaneReport(report);
    if (next === null) return;
    panes = next;
    later();
  });
  state.openVaults.onChange(later);
  state.mcpConnections.onChange(later);
  state.authService.onStateChange(later);
  onWaitingChanged(later);
  refresh();
  return { refresh };
}
