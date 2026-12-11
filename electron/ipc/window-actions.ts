/** Window actions the page asks for: closing the window the way its close button does (hide to the tray). */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';

export function registerWindowActionHandlers(): void {
  ipcMain.handle('window_close', () => {
    const win = AppState.getInstance().getMainWindow();
    if (win && !win.isDestroyed()) win.close();
  });
}
