/**
 * Undo on a chat's memory note (spec M4.5): the user's own action in the window, so it asks nothing.
 * The change is read from the saved chat, which holds all Undo needs, so it works after a restart.
 */

import { ipcMain } from 'electron';
import type { ChatEvent } from '../services/chats/chat-events.js';
import type { SavedChats } from '../services/chats/saved-chats.js';
import { keepMemory } from '../services/memory/memory-manage.js';
import type { VaultRoles } from '../services/memory/memory-overview.js';
import { MemoryError, undoMemoryChange, type MemoryPorts } from '../services/memory/memory-store.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemoryNoteDeps {
  saved: Pick<SavedChats, 'read'>;
  viewerId(): string | null;
  /** Every open vault: Undo is not limited to the chat's reach. */
  ports(): MemoryPorts;
  /** The user's roles in the open team vaults: Keep and Undo need an editor or admin. */
  roles(): Promise<VaultRoles>;
  note(chatId: string, event: ChatEvent): void;
}

type Changed = Extract<ChatEvent, { type: 'memory_changed' }>;

const NOT_HERE = 'That memory note is not in this chat any more.';

const text = (raw: unknown, key: string): string => {
  const value = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
  if (typeof value !== 'string' || value === '') throw new Error(NOT_HERE);
  return value;
};

async function noteOf(deps: MemoryNoteDeps, chatId: string, noteId: string): Promise<{ note: Changed; events: readonly ChatEvent[] }> {
  const chat = await deps.saved.read(chatId, deps.viewerId(), { pictures: false });
  const events = chat?.events ?? [];
  const note = events.find((e): e is Changed => e.type === 'memory_changed' && e.id === noteId);
  if (!note) throw new Error(NOT_HERE);
  if (events.some((e) => e.type === 'memory_undone' && e.id === noteId)) throw new Error('This change was undone already.');
  return { note, events };
}

export async function undoMemoryNote(deps: MemoryNoteDeps, raw: unknown): Promise<void> {
  const chatId = text(raw, 'chatId');
  const noteId = text(raw, 'noteId');
  const { note } = await noteOf(deps, chatId, noteId);
  undoMemoryChange(deps.ports(), await deps.roles(), note.change);
  deps.note(chatId, { type: 'memory_undone', id: noteId });
}

/** Keep on the note of a team memory that waits for review: the user's own action, for the whole team. */
export async function keepMemoryNote(deps: MemoryNoteDeps, raw: unknown): Promise<void> {
  const chatId = text(raw, 'chatId');
  const noteId = text(raw, 'noteId');
  const { note, events } = await noteOf(deps, chatId, noteId);
  if (events.some((e) => e.type === 'memory_kept' && e.id === noteId)) throw new Error('This change was kept already.');
  const { change } = note;
  if (change.action !== 'saved' && change.action !== 'edited') throw new Error('Only a saved or changed memory can be kept.');
  try {
    keepMemory(deps.ports(), await deps.roles(), { vaultId: change.vault.id, memoryId: change.memory_id, at: change.at });
  } catch (err) {
    // Kept elsewhere already (Settings, Memory, or another chat's note): the note only needs to say so.
    if (!(err instanceof MemoryError && err.code === 'NOT_WAITING')) throw err;
  }
  deps.note(chatId, { type: 'memory_kept', id: noteId });
}

export function registerMemoryNoteHandlers(deps: () => MemoryNoteDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_undo', async (_e, raw) => undoMemoryNote(deps(), raw));
  ipc.handle('memory_keep_note', async (_e, raw) => keepMemoryNote(deps(), raw));
}
