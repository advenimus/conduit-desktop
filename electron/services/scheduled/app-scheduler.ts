// The app's scheduler: scheduled chats kept in the data folder beside the saved chats, runs started on
// the app's chat host with the signed-in account's open vaults. It checks again whenever something a
// waiting run waits on changes: a vault opens, the account or its plan changes, a chat stops working,
// or the computer wakes.

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { powerMonitor, safeStorage } from 'electron';
import { AppState } from '../state.js';
import { getDataDir } from '../env-config.js';
import { getAutoUnlockStore } from '../vault/auto-unlock-electron.js';
import { isUsable } from '../open-vaults.js';
import { isVaultOpenIn } from '../chats/app-vault-lock-pause.js';
import { vaultNameOf } from '../vault-name.js';
import { createScheduledChatsStore } from './scheduled-chats-store.js';
import { SCHEDULED_CHANGED_EVENT } from './scheduled-view.js';
import { Scheduler, type ScheduledChatsStore } from './scheduler.js';
import { appPlanCheck } from './app-plan-check.js';
import type { ScheduledIpcDeps } from '../../ipc/scheduled.js';
import { fullAutoAllowed } from '../../ipc/settings.js';
import { outsideWindowUnlockWaits } from '../../ipc/tray.js';

export const SCHEDULED_CHATS_DIR = path.join('chats', 'scheduled');
const LOG = '[scheduled]';

let store: ScheduledChatsStore | null = null;
let scheduler: Scheduler | null = null;
const changeListeners = new Set<() => void>();

/** Told whenever the scheduled chats change or a run starts, as the window is; returns a stop. */
export function onScheduledChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function appScheduledChatsStore(): ScheduledChatsStore {
  store ??= createScheduledChatsStore({
    secureStore: safeStorage,
    // The same check the saved chats use: no OS keyring (or a weak one) means nothing is saved.
    storeUsable: async () => (await getAutoUnlockStore().status()).usable,
    dir: () => path.join(getDataDir(), SCHEDULED_CHATS_DIR),
  });
  return store;
}

export function appScheduler(): Scheduler {
  if (scheduler) return scheduler;
  const state = AppState.getInstance();
  scheduler = new Scheduler({
    store: appScheduledChatsStore(),
    host: state.chatHost,
    now: () => Date.now(),
    newId: randomUUID,
    viewer: () => state.authService.getAuthState().user?.id ?? null,
    vaults: {
      isOpen: (vaultId) => isVaultOpenIn(state.openVaults, vaultId),
      anyOpen: () => state.openVaults.list().some(isUsable),
    },
    changed: () => {
      const win = state.getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(SCHEDULED_CHANGED_EVENT);
      for (const listener of changeListeners) listener();
    },
    plan: appPlanCheck(),
    unlockWaits: outsideWindowUnlockWaits,
  });
  state.scheduledChats = scheduler;
  return scheduler;
}

export function appScheduledDeps(): ScheduledIpcDeps {
  const state = AppState.getInstance();
  return {
    scheduler: appScheduler(),
    openVaultName: (vaultId) => {
      const open = state.openVaults.get(vaultId);
      return open === null ? null : vaultNameOf(open);
    },
    now: () => Date.now(),
    fullAutoAllowed,
  };
}

/** The account and the tier the app knows it holds: a change of either may change what the plan allows. */
function planOf(auth: { readonly user: { readonly id: string } | null; readonly profile: { readonly tier_id: string | null } | null }): string {
  return JSON.stringify([auth.user?.id ?? null, auth.profile?.tier_id ?? null]);
}

/** Starts the timer after app 'ready' and checks again whenever a waiting run may start. */
export function startAppScheduler(): void {
  const state = AppState.getInstance();
  const s = appScheduler();
  const check = () => {
    s.check().catch((err) => console.error(`${LOG} the check for due runs failed`, { name: err instanceof Error ? err.name : 'Error' }));
  };
  state.openVaults.onChange(check);
  let plan = planOf(state.authService.getAuthState());
  state.authService.onStateChange((auth) => {
    if (planOf(auth) !== plan) s.planChanged();
    plan = planOf(auth);
    check();
  });
  state.authService.onPlanChanged(() => {
    s.planChanged();
    check();
  });
  state.onChatWorkChanged(check);
  powerMonitor.on('resume', check);
  s.start().catch((err) => console.error(`${LOG} the scheduled chats could not be read`, { name: err instanceof Error ? err.name : 'Error' }));
}

export function stopAppScheduler(): void {
  scheduler?.stop();
}
