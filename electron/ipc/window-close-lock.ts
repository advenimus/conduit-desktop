/**
 * Closing the main window hides it to the tray and locks every open vault first. The screen is
 * told it locked only when a vault was locked, so it never shows locked while one is still open.
 */

import type { LockCause } from './vault-events.js';

export const LOCKED_BY_SYSTEM_EVENT = 'vault-locked-by-system';

export interface ClosingWindow {
  isDestroyed(): boolean;
  hide(): void;
  readonly webContents: { send(channel: string, payload: unknown): void };
}

export interface WindowCloseDeps {
  /** lockOpenVaults: true when any vault was locked. */
  lockEveryVault(cause: LockCause): Promise<boolean>;
}

export async function lockAndHideOnClose(win: ClosingWindow, deps: WindowCloseDeps): Promise<void> {
  let locked = false;
  try {
    locked = await deps.lockEveryVault('window-close');
  } catch (err) {
    console.error('[main] locking the vaults on window close failed', { name: err instanceof Error ? err.name : 'Error' });
  }
  if (win.isDestroyed()) return;
  if (locked) win.webContents.send(LOCKED_BY_SYSTEM_EVENT, { reason: 'window-closed' });
  win.hide();
}
