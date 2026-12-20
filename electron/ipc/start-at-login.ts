/**
 * The Start at login switch in Settings, General. It reads and writes the same system entry as the
 * tray menu's switch, so it works where there is no tray (Linux without one).
 */

import { ipcMain } from 'electron';
import type { StartAtLogin } from '../services/tray/start-at-login.js';

export function registerStartAtLoginHandlers(login: StartAtLogin, changed: () => void): void {
  ipcMain.handle('start_at_login_get', () => login.isOn());

  ipcMain.handle('start_at_login_set', (_e, args: { on: boolean }) => {
    if (typeof args?.on !== 'boolean') throw new Error('Invalid start at login value');
    login.set(args.on);
    changed();
    return login.isOn();
  });
}
