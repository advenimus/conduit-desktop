// The app's saved chats: kept in the data folder, so dev and production builds each have their own,
// and encrypted with a key the OS secure store seals. Never synced.

import path from 'node:path';
import { safeStorage } from 'electron';
import { getDataDir } from '../env-config.js';
import { getAutoUnlockStore } from '../vault/auto-unlock-electron.js';
import { isUsable, type OpenVault } from '../open-vaults.js';
import { scrubberFor } from '../../ipc-server/secret-guard.js';
import type { Scrub } from '../action-log/action-redaction.js';
import { createSavedChats, type SavedChats } from './saved-chats.js';
import { savedEventTap, type SavedEventTap } from './saved-event-tap.js';
import { setChatTitleSource } from './chat-title-now.js';

export const SAVED_CHATS_DIR = path.join('chats', 'saved');

let saved: SavedChats | null = null;
let tap: SavedEventTap<SavedChats> | null = null;

/** The saved chats as the chat recorder writes to them, telling listeners of each event saved. */
export function appSavedChatsTap(): SavedEventTap<SavedChats> {
  tap ??= savedEventTap(appSavedChats());
  return tap;
}

export function appSavedChats(): SavedChats {
  if (saved) return saved;
  saved = createSavedChats({
    secureStore: safeStorage,
    // The same check the saved unlock and the activity log use: no OS keyring (or a weak one) means nothing is saved.
    storeUsable: async () => (await getAutoUnlockStore().status()).usable,
    dir: () => path.join(getDataDir(), SAVED_CHATS_DIR),
    now: () => Date.now(),
  });
  const opened = saved;
  setChatTitleSource((chatId) => opened.titleNow(chatId));
  return saved;
}

/** Scrubs with every open vault the user can use now, whichever is in front. */
export function openVaultsScrub(openVaults: { list(): readonly OpenVault<{ isUnlocked(): boolean }>[] }): Scrub | null {
  return scrubberFor(openVaults.list().filter(isUsable).map((o) => o.vault));
}
