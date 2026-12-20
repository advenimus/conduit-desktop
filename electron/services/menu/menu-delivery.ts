// A menu command reaches the main window. With the window closed to the tray the command would happen
// out of sight, so the window comes back first; Close Tab then has no tab in front and does nothing.

export const MENU_ACTION_EVENT = 'menu-action';

const NEEDS_A_SHOWN_TAB: ReadonlySet<string> = new Set(['close-tab']);

export interface MenuWindow {
  isVisible(): boolean;
  isMinimized(): boolean;
  readonly webContents: { isLoading(): boolean; send(channel: string, action: string): void };
}

/** `show` brings the main window forward, opening one when there is none, and returns it. */
export function deliverMenuAction<W extends MenuWindow>(action: string, current: W | null, show: () => W): void {
  const shown = current !== null && current.isVisible() && !current.isMinimized();
  if (!shown && NEEDS_A_SHOWN_TAB.has(action)) return;
  const win = shown ? current : show();
  if (!win.webContents.isLoading()) win.webContents.send(MENU_ACTION_EVENT, action);
}
