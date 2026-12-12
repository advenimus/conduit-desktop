/**
 * The memories on the Home "Agent learnings" card (spec M4.5): the newest an agent saved in the
 * open vaults, opened here, and Undo for a row. Undo is the user's own action, so it asks nothing.
 */

import { ipcMain } from 'electron';
import { recentAgentMemories, undoHomeMemory } from '../services/memory/memory-home.js';
import type { HomeMemory } from '../services/memory/memory-model.js';
import type { MemoryPorts, VaultRoles } from '../services/memory/memory-store.js';
import { fieldsOf, textArg } from './memory-args.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemoryHomeDeps {
  /** Every open vault: the card is not limited to any chat's reach. */
  ports(): MemoryPorts;
  /** The user's roles in the open team vaults: Undo needs an editor or admin. */
  roles(): Promise<VaultRoles>;
}

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;


function limitOf(raw: unknown): number {
  const value = fieldsOf(raw).limit;
  if (value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('limit must be a number.');
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value)));
}

export function listHomeMemories(deps: MemoryHomeDeps, raw: unknown): HomeMemory[] {
  return recentAgentMemories(deps.ports(), limitOf(raw));
}

export async function undoHomeMemoryRow(deps: MemoryHomeDeps, raw: unknown): Promise<void> {
  const request = { vaultId: textArg(raw, 'vaultId'), memoryId: textArg(raw, 'memoryId'), at: textArg(raw, 'at') };
  undoHomeMemory(deps.ports(), await deps.roles(), request);
}

export function registerMemoryHomeHandlers(deps: () => MemoryHomeDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_home_list', async (_e, raw) => listHomeMemories(deps(), raw));
  ipc.handle('memory_home_undo', async (_e, raw) => undoHomeMemoryRow(deps(), raw));
}
