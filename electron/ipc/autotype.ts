/**
 * IPC handlers for global auto-type (OS-level keystroke simulation).
 *
 * Allows typing credentials into any focused application window,
 * not just Conduit's own sessions.
 */

import { ipcMain } from 'electron';
import { globalTypeText } from '../services/autotype/global-type.js';

export function registerAutotypeHandlers(): void {
  /** Type a single text string into the focused OS window. */
  ipcMain.handle('autotype:global_type', async (_e, args: { text: string }) => {
    await globalTypeText(args.text);
  });
}
