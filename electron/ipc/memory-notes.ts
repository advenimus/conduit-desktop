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
import { textArg } from './memory-args.js';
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
const UNDONE = 'This change was undone already.';
const KEPT = 'This change was kept already.';

const text = (raw: unknown, key: string): string => textArg(raw, key, NOT_HERE);

/**
 * Notes whose Undo or Keep ran or is running in this app. A second click reads the saved chat before
 * the first has marked the note, so without this an Undo of a forget would make the memory twice.
 * A failed run frees its note again.
 */
export type NoteClaims = Set<string>;

async function claimOnce(claimed: NoteClaims, what: 'undo' | 'keep', chatId: string, noteId: string, done: string, run: () => Promise<void>): Promise<void> {
  const key = `${what}\n${chatId}\n${noteId}`;
  if (claimed.has(key)) throw new Error(done);
  claimed.add(key);
  try {
    await run();
  } catch (err) {
    claimed.delete(key);
    throw err;
  }
}

async function noteOf(deps: MemoryNoteDeps, chatId: string, noteId: string): Promise<{ note: Changed; events: readonly ChatEvent[] }> {
  const chat = await deps.saved.read(chatId, deps.viewerId(), { pictures: false });
  const events = chat?.events ?? [];
  const note = events.find((e): e is Changed => e.type === 'memory_changed' && e.id === noteId);
  if (!note) throw new Error(NOT_HERE);
  if (events.some((e) => e.type === 'memory_undone' && e.id === noteId)) throw new Error(UNDONE);
  return { note, events };
}

export async function undoMemoryNote(deps: MemoryNoteDeps, raw: unknown, claims: NoteClaims = new Set()): Promise<void> {
  const chatId = text(raw, 'chatId');
  const noteId = text(raw, 'noteId');
  await claimOnce(claims, 'undo', chatId, noteId, UNDONE, async () => {
    const { note } = await noteOf(deps, chatId, noteId);
    undoMemoryChange(deps.ports(), await deps.roles(), note.change);
    deps.note(chatId, { type: 'memory_undone', id: noteId });
  });
}

/** Keep on the note of a team memory that waits for review: the user's own action, for the whole team. */
export async function keepMemoryNote(deps: MemoryNoteDeps, raw: unknown, claims: NoteClaims = new Set()): Promise<void> {
  const chatId = text(raw, 'chatId');
  const noteId = text(raw, 'noteId');
  await claimOnce(claims, 'keep', chatId, noteId, KEPT, async () => {
    const { note, events } = await noteOf(deps, chatId, noteId);
    if (events.some((e) => e.type === 'memory_kept' && e.id === noteId)) throw new Error(KEPT);
    const { change } = note;
    if (change.action !== 'saved' && change.action !== 'edited') throw new Error('Only a saved or changed memory can be kept.');
    try {
      keepMemory(deps.ports(), await deps.roles(), { vaultId: change.vault.id, memoryId: change.memory_id, at: change.at });
    } catch (err) {
      // Kept elsewhere already (Settings, Memory, or another chat's note): the note only needs to say so.
      if (!(err instanceof MemoryError && err.code === 'NOT_WAITING')) throw err;
    }
    deps.note(chatId, { type: 'memory_kept', id: noteId });
  });
}

export function registerMemoryNoteHandlers(deps: () => MemoryNoteDeps, ipc: IpcRegistrar = ipcMain): void {
  const claims: NoteClaims = new Set();
  ipc.handle('memory_undo', async (_e, raw) => undoMemoryNote(deps(), raw, claims));
  ipc.handle('memory_keep_note', async (_e, raw) => keepMemoryNote(deps(), raw, claims));
}
