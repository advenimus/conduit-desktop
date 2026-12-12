/**
 * The answers to the card that offers a small personal vault for memories about the user (spec
 * M4.9): Not now, and "the vault is made", which makes it the memory home and lands the saves the
 * card held. Both are the user's own action in the window.
 */

import { ipcMain } from 'electron';
import type { MemoryVaultRegistry } from '../services/memory/app-memory.js';
import type { HomeVault } from '../services/memory/default-home.js';
import { chooseMemoryHome } from '../services/memory/memory-home-choice.js';
import type { HomeOffers, WaitingSave } from '../services/memory/memory-home-offer.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemoryOfferDeps {
  offers: HomeOffers;
  openVaults: MemoryVaultRegistry;
  chosenHome: { set(home: HomeVault | null): void };
  /** Saves one held save in the chat; throws when it cannot. */
  land(chatId: string, save: WaitingSave): void;
  /** Tells the chat a held save was not kept. */
  failed(chatId: string, save: WaitingSave, error: unknown): void;
}

const NOT_OPEN = 'That vault is not open.';

const text = (raw: unknown, key: string): string => {
  const value = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
  if (typeof value !== 'string' || value === '') throw new Error(`${key} is required.`);
  return value;
};

const filePathOf = (vault: unknown): string => (vault as { getFilePath(): string }).getFilePath();

export function registerMemoryOfferHandlers(deps: () => MemoryOfferDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_offer_decline', async (_e, raw) => {
    deps().offers.decline(text(raw, 'chatId'), text(raw, 'offerId'));
  });
  ipc.handle('memory_offer_created', async (_e, raw) => {
    const d = deps();
    const chatId = text(raw, 'chatId');
    const path = text(raw, 'path');
    d.offers.created(chatId, text(raw, 'offerId'), {
      home: () => {
        const made = d.openVaults.list().find((v) => v.kind === 'personal' && filePathOf(v.vault) === path);
        if (!made) throw new Error(NOT_OPEN);
        d.chosenHome.set(chooseMemoryHome(d.openVaults, made.id));
      },
      land: (save) => d.land(chatId, save),
      failed: (save, error) => d.failed(chatId, save, error),
    });
  });
}
