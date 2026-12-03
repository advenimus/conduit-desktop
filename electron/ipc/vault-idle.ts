/**
 * Electron side of the optional idle auto-lock (services/vault/idle-lock.ts): powerMonitor idle
 * time and screen lock, the settings value, and the same lock of every vault that is not trusted,
 * plus renderer notice, that the tray hide path uses. Trusted vaults stay open for agents.
 */

import { powerMonitor, type BrowserWindow } from 'electron';
import { AppState } from '../services/state.js';
import { idleLockMinutes, type RawSettings } from '../services/sync/host-electron-settings.js';
import { startIdleLock } from '../services/vault/idle-lock.js';
import { lockWhenAwayFromMain } from './vault.js';
import { hasVaultToLockWhenAway } from './vault-locks.js';
import { trustPolicy } from './vault-trust.js';
import { readSettings } from './settings.js';
import { LOCKED_BY_SYSTEM_EVENT, lockedNotice } from './window-close-lock.js';

/** Starts the idle checks; returns the stop function for before-quit. */
export function startVaultIdleLock(getMainWindow: () => BrowserWindow | null): () => void {
  const state = AppState.getInstance();
  return startIdleLock({
    minutes: () => idleLockMinutes(readSettings() as unknown as RawSettings),
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    canLock: () => hasVaultToLockWhenAway(state, trustPolicy()),
    lock: async (trigger) => {
      const notice = lockedNotice(trigger, await lockWhenAwayFromMain('other'));
      const win = getMainWindow();
      if (notice !== null && win && !win.isDestroyed()) win.webContents.send(LOCKED_BY_SYSTEM_EVENT, notice);
    },
    onLockScreen: (listener) => {
      powerMonitor.on('lock-screen', listener);
      return () => {
        powerMonitor.removeListener('lock-screen', listener);
      };
    },
  });
}
