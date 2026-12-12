/**
 * The memories on the Home "Agent learnings" card (spec M4.5): the newest an agent saved in the
 * open vaults, opened here, and Undo for a row. Undo is the user's own action, so it asks nothing.
 */

import { ipcMain } from 'electron';
import { recentAgentMemories, undoHomeMemory } from '../services/memory/memory-home.js';
import type { HomeMemory } from '../services/memory/memory-model.js';
import type { MemoryPorts, VaultRoles } from '../services/memory/memory-store.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemoryHomeDeps {
  /** Every open vault: the card is not limited to any chat's reach. */
  ports(): MemoryPorts;
  /** The user's roles in the open team vaults: Undo needs an editor or admin. */
  roles(): Promise<VaultRoles>;
}

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

const fields = (raw: unknown): Record<string, unknown> => (raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});

const text = (raw: unknown, key: string): string => {
  const value = fields(raw)[key];
  if (typeof value !== 'string' || value === '') throw new Error(`${key} is required.`);
  return value;
};

function limitOf(raw: unknown): number {
  const value = fields(raw).limit;
  if (value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('limit must be a number.');
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value)));
}

export function listHomeMemories(deps: MemoryHomeDeps, raw: unknown): HomeMemory[] {
  return recentAgentMemories(deps.ports(), limitOf(raw));
}

export async function undoHomeMemoryRow(deps: MemoryHomeDeps, raw: unknown): Promise<void> {
  const request = { vaultId: text(raw, 'vaultId'), memoryId: text(raw, 'memoryId'), at: text(raw, 'at') };
  undoHomeMemory(deps.ports(), await deps.roles(), request);
}

export function registerMemoryHomeHandlers(deps: () => MemoryHomeDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_home_list', async (_e, raw) => listHomeMemories(deps(), raw));
  ipc.handle('memory_home_undo', async (_e, raw) => undoHomeMemoryRow(deps(), raw));
}
