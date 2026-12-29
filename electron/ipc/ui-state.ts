/**
 * Lightweight key-value store for transient UI state that should persist across restarts.
 * Backed by a JSON file in the app's userData directory.
 * Separate from settings.json to keep typed app config clean.
 */

import { ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { getDataDir } from '../services/env-config.js';
import { overwriteFileAtomic } from '../services/sync/paths.js';
import { readForSave, readSaved } from './saved-file.js';

function uiStatePath(): string {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'ui-state.json');
}

/** Throws when the file is there but cannot be read: a choice kept in it, such as hidden addresses, is then unknown, not unset. */
export function readAll(): Record<string, unknown> {
  return readSaved(uiStatePath());
}

export function writeAll(data: Record<string, unknown>): void {
  overwriteFileAtomic(uiStatePath(), JSON.stringify(data, null, 2));
}

/** Saves one value beside the others. */
export function saveValue(key: string, value: unknown): void {
  writeAll({ ...readForSave(uiStatePath()), [key]: value });
}

export function registerUiStateHandlers(): void {
  ipcMain.handle('ui_state_get', async (_e, args: { key: string }) => {
    const all = readAll();
    return all[args.key] ?? null;
  });

  ipcMain.handle('ui_state_set', async (_e, args: { key: string; value: unknown }) => {
    saveValue(args.key, args.value);
  });
}
