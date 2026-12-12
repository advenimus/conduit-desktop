/**
 * Undo on a chat's memory note (spec M4.5): the user's own action in the window, so it asks nothing.
 * The change is read from the saved chat, which holds all Undo needs, so it works after a restart.
 */

import { ipcMain } from 'electron';
import type { ChatEvent } from '../services/chats/chat-events.js';
import type { SavedChats } from '../services/chats/saved-chats.js';
import { undoMemoryChange, type MemoryPorts } from '../services/memory/memory-store.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface MemoryNoteDeps {
  saved: Pick<SavedChats, 'read'>;
  viewerId(): string | null;
  /** Every open vault: Undo is not limited to the chat's reach. */
  ports(): MemoryPorts;
  note(chatId: string, event: ChatEvent): void;
}

const NOT_HERE = 'That memory note is not in this chat any more.';

const text = (raw: unknown, key: string): string => {
  const value = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
  if (typeof value !== 'string' || value === '') throw new Error(NOT_HERE);
  return value;
};

export async function undoMemoryNote(deps: MemoryNoteDeps, raw: unknown): Promise<void> {
  const chatId = text(raw, 'chatId');
  const noteId = text(raw, 'noteId');
  const chat = await deps.saved.read(chatId, deps.viewerId(), { pictures: false });
  const events = chat?.events ?? [];
  const note = events.find((e): e is Extract<ChatEvent, { type: 'memory_changed' }> => e.type === 'memory_changed' && e.id === noteId);
  if (!note) throw new Error(NOT_HERE);
  if (events.some((e) => e.type === 'memory_undone' && e.id === noteId)) throw new Error('This change was undone already.');
  undoMemoryChange(deps.ports(), note.change);
  deps.note(chatId, { type: 'memory_undone', id: noteId });
}

export function registerMemoryNoteHandlers(deps: () => MemoryNoteDeps, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('memory_undo', async (_e, raw) => undoMemoryNote(deps(), raw));
}
