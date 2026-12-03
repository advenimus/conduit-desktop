/**
 * Closing the main window hides it to the tray and first locks every vault that is not trusted;
 * trusted vaults stay open for agents. The screen is told it locked only when a vault was locked,
 * so it never shows locked while one is still open, and it is told when some vaults stayed open.
 */

import type { LockCause } from './vault-events.js';
import type { AwayLockResult } from './vault-locks.js';

export const LOCKED_BY_SYSTEM_EVENT = 'vault-locked-by-system';

export interface LockedBySystemNotice {
  readonly reason: string;
  /** Trusted vaults stayed open: the window keeps them and drops only the vaults that locked. */
  readonly stillOpen?: true;
}

/** What the window hears after a lock from the main process; null when nothing locked. */
export function lockedNotice(reason: string, result: AwayLockResult): LockedBySystemNotice | null {
  if (!result.locked) return null;
  return result.keptOpen > 0 ? { reason, stillOpen: true } : { reason };
}

export interface ClosingWindow {
  isDestroyed(): boolean;
  hide(): void;
  readonly webContents: { send(channel: string, payload: unknown): void };
}

export interface WindowCloseDeps {
  /** vault-locks.ts lockWhenAway with the trust records of this computer. */
  lockWhenAway(cause: LockCause): Promise<AwayLockResult>;
}

export async function lockAndHideOnClose(win: ClosingWindow, deps: WindowCloseDeps): Promise<void> {
  let notice: LockedBySystemNotice | null = null;
  try {
    notice = lockedNotice('window-closed', await deps.lockWhenAway('window-close'));
  } catch (err) {
    console.error('[main] locking the vaults on window close failed', { name: err instanceof Error ? err.name : 'Error' });
  }
  if (win.isDestroyed()) return;
  if (notice !== null) win.webContents.send(LOCKED_BY_SYSTEM_EVENT, notice);
  win.hide();
}
