// What waits in each saved chat, in a sealed file of its own beside the chat's: not chat events, since
// an older desktop does not continue a chat that holds an event type it does not know. A message is
// written, and marked as handed over, before the call that did it returns. One that left the list
// leaves the file only in the store's turn, after the chat event that says where it went. So a crash
// at any moment leaves each message in the file, in the chat, or in both, and both reads as sent.

import fs from 'node:fs';
import path from 'node:path';
import type { ChatEvent } from './chat-events.js';
import { isChatId } from './chat-record.js';
import { redactChatEvent, WITHHELD } from './chat-redaction.js';
import type { Scrub } from '../action-log/action-redaction.js';
import { openLine, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';

export const WAITING_EXT = '.waiting';
const FILE_VERSION = 1;
const LOG = '[chats]';
const NOT_READ = 'The waiting messages of this chat could not be read. Try again.';

const errName = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

/** A waiting message as it is kept: its words as the saved chat would keep them. */
export interface KeptWaiting {
  readonly id: string;
  readonly text: string;
  /** Scrubbing changed the words, so they are no longer what the user wrote. */
  readonly masked?: true;
  /** 'handed': given to the provider, and not known to be read. */
  readonly state: 'waiting' | 'handed' | 'unsure';
  /** What the provider got it as, to look for it in the provider's own history. */
  readonly handover?: string;
}

/** Where the queue keeps what waits. */
export interface WaitingStore {
  /** What was kept of a chat before this run; a message its record already shows is left out. Null once when it was damaged, and is gone. */
  load(chatId: string): Promise<readonly KeptWaiting[] | null>;
  /** The chat's list now. What is new or changed is kept when this returns, what left it a moment later. False when it could not be kept. */
  save(chatId: string, messages: readonly KeptWaiting[]): boolean;
  /** The words as they may be kept. */
  keep(text: string): Pick<KeptWaiting, 'text' | 'masked'>;
}

const STATES: ReadonlySet<unknown> = new Set<KeptWaiting['state']>(['waiting', 'handed', 'unsure']);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

function parseMessage(raw: unknown): KeptWaiting | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, text, masked, state, handover } = raw as Record<string, unknown>;
  if (!isText(id) || !isText(text) || !STATES.has(state)) return null;
  return { id, text, ...(masked === true ? { masked } : {}), state: state as KeptWaiting['state'], ...(isText(handover) ? { handover } : {}) };
}

/** The messages in a file's opened line; null for a line that did not open or is of another version. */
function parseFile(text: string | null): KeptWaiting[] | null {
  if (text === null) return null;
  const { v, messages } = JSON.parse(text) as { v?: unknown; messages?: unknown };
  if (v !== FILE_VERSION || !Array.isArray(messages)) return null;
  return messages.flatMap((m) => parseMessage(m) ?? []);
}

/** The waiting messages the chat's own events already show as sent or read. */
export function shownWaiting(events: Iterable<ChatEvent>): Set<string> {
  const shown = new Set<string>();
  for (const event of events) {
    if (event.type === 'user_message' && Array.isArray(event.waitingIds)) event.waitingIds.forEach((id) => shown.add(id));
  }
  return shown;
}

const aadOf = (chatId: string) => Buffer.from(`conduit-saved-chat-waiting-v1:${chatId}`);

export interface WaitingFiles {
  /** Null for a damaged file, which goes; the chat has none after that. */
  read(chatId: string): readonly KeptWaiting[] | null;
  /** Writes what is new or changed at once; a message that left the list stays until `settle`. False when the write failed. */
  put(chatId: string, messages: readonly KeptWaiting[]): boolean;
  /** Writes the chat's latest list again, for one that could not be written before. */
  again(chatId: string): void;
  /** In the store's turn: takes out what had left the list when `messages` was put. */
  settle(chatId: string, messages: readonly KeptWaiting[]): void;
  remove(chatId: string): void;
  /** Removes every file; the lists of this run can be written again. */
  removeAll(): void;
  /** Removes the files whose chat is gone, as an older desktop leaves one when it deletes the chat. */
  sweep(): void;
}

export function waitingFiles(deps: { dir(): string; key(): Buffer | null; /** The chat has a file of its own. */ onDisk(chatId: string): boolean; /** The chat runs, or is held in memory. */ inUse(chatId: string): boolean }): WaitingFiles {
  const fileOf = (chatId: string) => path.join(deps.dir(), `${chatId}${WAITING_EXT}`);
  /** Each list of this run as last put. */
  const latest = new Map<string, readonly KeptWaiting[]>();
  /** Each file as last read or written. */
  const files = new Map<string, readonly KeptWaiting[]>();

  const chatsWithFiles = (): string[] => {
    if (!fs.existsSync(deps.dir())) return [];
    return fs.readdirSync(deps.dir()).filter((name) => name.endsWith(WAITING_EXT)).map((name) => name.slice(0, -WAITING_EXT.length)).filter(isChatId);
  };

  const read = (chatId: string): readonly KeptWaiting[] | null => {
    const known = files.get(chatId);
    if (known) return known;
    const key = deps.key();
    if (key === null || !fs.existsSync(fileOf(chatId))) return [];
    let sealed: string;
    try {
      sealed = fs.readFileSync(fileOf(chatId), 'utf8');
    } catch (err) {
      // Not taken for an empty list, which the next change would write over it.
      console.warn(`${LOG} the waiting messages of a chat could not be read`, { name: errName(err) });
      throw new Error(NOT_READ);
    }
    const messages = parseFile(openLine(key, aadOf(chatId), sealed.trim()));
    if (messages === null) {
      console.warn(`${LOG} the waiting messages of a chat are damaged; they are gone`);
      fs.rmSync(fileOf(chatId), { force: true });
    }
    files.set(chatId, messages ?? []);
    return messages;
  };

  const write = (chatId: string, from: (file: readonly KeptWaiting[]) => readonly KeptWaiting[]): boolean => {
    const key = deps.key();
    if (key === null || !deps.onDisk(chatId)) return true;
    try {
      const file = read(chatId) ?? [];
      const messages = from(file);
      if (JSON.stringify(messages) === JSON.stringify(file)) return true;
      if (messages.length === 0) fs.rmSync(fileOf(chatId), { force: true });
      else writeAtomic(fileOf(chatId), `${sealLine(key, aadOf(chatId), JSON.stringify({ v: FILE_VERSION, messages }))}\n`);
      files.set(chatId, messages);
      return true;
    } catch (err) {
      console.warn(`${LOG} could not save the waiting messages of a chat; they are written with the next change`, { name: errName(err) });
      return false;
    }
  };

  /** Writes the latest list, with those the file holds beyond it that `stays` keeps ahead of it. */
  const writeWith = (chatId: string, stays: (message: KeptWaiting) => boolean): boolean => {
    const now = latest.get(chatId) ?? [];
    const listed = new Set(now.map((m) => m.id));
    return write(chatId, (file) => [...file.filter((m) => !listed.has(m.id) && stays(m)), ...now]);
  };

  const again = (chatId: string): boolean => !latest.has(chatId) || writeWith(chatId, () => true);

  const remove = (chatId: string): void => {
    fs.rmSync(fileOf(chatId), { force: true });
    latest.delete(chatId);
    files.delete(chatId);
  };

  return {
    read,
    put: (chatId, messages) => {
      latest.set(chatId, messages);
      return again(chatId);
    },
    again: (chatId) => void again(chatId),
    settle: (chatId, messages) => {
      const then = new Set(messages.map((m) => m.id));
      writeWith(chatId, (m) => then.has(m.id));
    },
    remove,
    removeAll: () => {
      for (const chatId of chatsWithFiles()) fs.rmSync(fileOf(chatId), { force: true });
      files.clear();
    },
    sweep: () => {
      for (const chatId of chatsWithFiles()) if (!deps.onDisk(chatId) && !deps.inUse(chatId)) remove(chatId);
    },
  };
}

/** The queue's store over the saved chats. */
export function savedWaiting(deps: {
  store(): { waiting(chatId: string): Promise<readonly KeptWaiting[] | null>; saveWaiting(chatId: string, messages: readonly KeptWaiting[]): boolean };
  /** Scrubs the secret values of every usable open vault; null when none is open. */
  scrub(): Scrub | null;
}): WaitingStore {
  return {
    load: (chatId) => deps.store().waiting(chatId),
    save: (chatId, messages) => deps.store().saveWaiting(chatId, messages),
    keep: (text) => {
      // Asked for inside, so a scrub that cannot be made withholds the words as a failed one does.
      const kept = redactChatEvent({ type: 'user_message', text }, (value) => deps.scrub()?.(value) ?? value);
      const words = kept.type === 'user_message' ? kept.text : WITHHELD;
      return words === text ? { text } : { text: words, masked: true };
    },
  };
}
