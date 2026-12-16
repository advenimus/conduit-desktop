/**
 * Chats saved on this computer, one file per chat: each line is one AES-256-GCM encrypted record
 * (the chat's header, then its events in order) under a random key sealed by the OS secure store,
 * the way the agent activity log is kept. Lines are only ever added, so a crash loses at most the
 * line being written; a line cut short is skipped when the chat is read and never joins the next one.
 * When the key cannot be used, chats are kept in memory until the app quits and nothing on disk is
 * touched. A write that fails keeps that chat's events in memory, and they are written ahead of the
 * next event saved. Nothing here leaves this computer. Screenshots are kept in files of their own beside the
 * chat (chat-screenshots.ts) and dropped after 30 days.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { ChatEvent } from './chat-events.js';
import { canSee, isChatId, parseChatLine, type ChatLine, type SavedChatHeader } from './chat-record.js';
import { changeMarks, NO_MARKS, parseMarks, userMarks, type ChatMarks, type ChatMarksChange, type KeptMarks } from './chat-marks.js';
import { chatScreenshots, mapImages, pictureCount, withoutPictures } from './chat-screenshots.js';
import { keptImage } from './chat-images.js';
import { endedInError, workingAtEnd } from './chat-pause.js';
import { messageTitle } from './chat-name.js';
import { secureStoreAvailable, type SecureStore } from '../secure-store/secure-store.js';
import { createLocalKey, FILE_MODE, openLine, openLocalKey, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';

const KEY_FILE = 'chats.key';
const CHAT_EXT = '.chat';
const MARKS_EXT = '.marks';
const LOG = '[chats]';
/** The head of a chat file read to list it: its header and first message are near the start. */
const HEAD_BYTES = 64 * 1024;
/** The end of a longer chat file read to list it: whether a reply was running is told by its last events. */
const TAIL_BYTES = 64 * 1024;
export const TITLE_MAX = 80;
/** How often a running app looks for screenshots that turned 30 days old. */
const DROP_EVERY_MS = 60 * 60 * 1000;

/** saved: on disk, encrypted. not_saved: the OS secret store is not usable here. unreadable: saved chats' key cannot be opened. */
export type SavedChatsStatus = 'saved' | 'not_saved' | 'unreadable';

export interface SavedChatsDeps {
  readonly secureStore: SecureStore;
  /** False when the OS secret store is missing or weak (a Linux desktop with no keyring). */
  storeUsable(): Promise<boolean>;
  dir(): string;
  now(): number;
}

export interface ReadOptions {
  /** false: the chat's events without their pictures, and no picture file is opened. Default true. */
  readonly pictures?: boolean;
}

export interface SavedChat {
  readonly header: SavedChatHeader;
  /** Oldest first. */
  readonly events: readonly ChatEvent[];
  /** Damaged lines in the chat's file. */
  readonly skipped: number;
}

export interface SavedChatSummary {
  readonly header: SavedChatHeader;
  /** The user's name for the chat, else the name made from its first message, else that message cut short; null before the first message. */
  readonly title: string | null;
  /** The title is the name made from the first message. */
  readonly autoTitled: boolean;
  /** The chat's last event; marking it does not change this. */
  readonly updatedAt: number;
  readonly marks: ChatMarks;
  /** Its record ends while a reply was running (Conduit closed while the chat was working), and it named a conversation to continue on. */
  readonly working: boolean;
  /** Its last reply ended in an error. */
  readonly failed: boolean;
  /** The scheduled chat this chat is a run of; null for a chat the user started. */
  readonly scheduleId: string | null;
  /** A run of a scheduled chat that started well after its run time. */
  readonly ranLate: boolean;
}

export interface ChatList {
  /** Newest activity first. */
  readonly chats: readonly SavedChatSummary[];
  /** Saved chats whose header cannot be read, so nobody is shown them. */
  readonly damaged: number;
}

/** Every call runs after the calls made before it, so events land in the order they came. Append never rejects. */
export interface SavedChats {
  status(): Promise<SavedChatsStatus>;
  /** Names a chat before its first event; its file is made with that event, so an empty chat is never saved. */
  begin(header: SavedChatHeader): void;
  append(chatId: string, event: ChatEvent): Promise<void>;
  /** null when there is no such chat, or `viewerId` may not see it. */
  read(chatId: string, viewerId: string | null, options?: ReadOptions): Promise<SavedChat | null>;
  list(viewerId: string | null): Promise<ChatList>;
  /** Pins, archives or names a chat; null when there is no such chat, or `viewerId` may not see it. */
  mark(chatId: string, viewerId: string | null, change: ChatMarksChange): Promise<ChatMarks | null>;
  /**
   * Names a chat by its first message, as a small model put it, once: false when the chat is not held
   * here, was named before, or the user already gave it a name of their own.
   */
  nameAutomatically(chatId: string, name: string): Promise<boolean>;
  /**
   * The chat's title now, at once: the user's name, else the made one, else its first message; null
   * when this store has not seen the chat yet. For places that name a chat outside its list row.
   */
  titleNow(chatId: string): string | null;
  /** false when there is no such chat, or `viewerId` may not see it. */
  remove(chatId: string, viewerId: string | null): Promise<boolean>;
  /** Only while unreadable: removes the chats no key opens and saves what is in memory under a new key. */
  startOver(): Promise<void>;
  /** Screenshots kept in the chats `viewerId` may see, on disk and in memory. */
  screenshotCount(viewerId: string | null): Promise<number>;
  /** Removes every screenshot of the chats `viewerId` may see, keeping the chats; returns how many. */
  deleteScreenshots(viewerId: string | null): Promise<number>;
}

interface Held {
  readonly at: number;
  readonly event: ChatEvent;
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

const aadOf = (chatId: string) => Buffer.from(`conduit-saved-chat-v1:${chatId}`);
const marksAadOf = (chatId: string) => Buffer.from(`conduit-saved-chat-marks-v1:${chatId}`);

const dropPicture = (image: unknown): unknown => (keptImage(image)?.kind === 'image' ? { kind: 'removed', reason: 'gone' } : image);

interface RunOf {
  scheduleId: string | null;
  ranLate: boolean;
}

/** A run records its scheduled chat with its first events, so the head of its file holds it. */
function runOf(events: Iterable<ChatEvent>): RunOf {
  for (const event of events) {
    if (event.type === 'scheduled_run' && typeof event.schedule_id === 'string') return { scheduleId: event.schedule_id, ranLate: event.late === true };
  }
  return { scheduleId: null, ranLate: false };
}

function titleOf(events: Iterable<ChatEvent>): string | null {
  for (const event of events) {
    if (event.type !== 'user_message') continue;
    const text = event.text.trim().split('\n')[0];
    return messageTitle(text, TITLE_MAX);
  }
  return null;
}

export function createSavedChats(deps: SavedChatsDeps): SavedChats {
  const keyFile = () => path.join(deps.dir(), KEY_FILE);
  const chatFile = (chatId: string) => path.join(deps.dir(), `${chatId}${CHAT_EXT}`);
  const marksFile = (chatId: string) => path.join(deps.dir(), `${chatId}${MARKS_EXT}`);
  const exists = (file: string) => fs.existsSync(file);
  let state: SavedChatsStatus | null = null;
  let key: Buffer | null = null;
  const headers = new Map<string, SavedChatHeader>();
  /** Events not on disk: the key cannot be used, or a write failed and they wait for the next write. */
  const held = new Map<string, Held[]>();
  /** Chat files whose end was checked this run, so a line cut short by a crash stays on a line of its own. */
  const tailChecked = new Set<string>();
  /** Marks read or set this run; a chat with no entry has none on disk yet, or they were not read. */
  const marks = new Map<string, KeptMarks>();
  /** Each listed chat file's head as last read, so listing again reads only files that changed. */
  const heads = new Map<string, { mtimeMs: number; size: number; header: SavedChatHeader | null; title: string | null; working: boolean; failed: boolean } & RunOf>();
  const shots = chatScreenshots(deps.dir, deps.now);
  /** Each chat's title from its first message, as far as this run has seen the chat. */
  const firstTitles = new Map<string, string | null>();
  const seenTitle = (chatId: string, title: string | null): void => {
    if (title !== null || !firstTitles.has(chatId)) firstTitles.set(chatId, title);
  };
  let shotsDroppedAt = Number.NEGATIVE_INFINITY;

  const dropOldShots = (): void => {
    if (deps.now() - shotsDroppedAt < DROP_EVERY_MS) return;
    shotsDroppedAt = deps.now();
    try {
      shots.dropExpired();
    } catch (err) {
      console.warn(`${LOG} could not remove screenshots 30 days old; they are tried again later`, { name: errName(err) });
    }
  };

  const savedFiles = (): string[] => {
    if (!exists(deps.dir())) return [];
    return fs.readdirSync(deps.dir()).filter((name) => name.endsWith(CHAT_EXT) && isChatId(name.slice(0, -CHAT_EXT.length)));
  };

  const openKey = async (): Promise<SavedChatsStatus> => {
    if (exists(keyFile())) {
      key = await openLocalKey(deps.secureStore, keyFile(), `${LOG} the saved chats key could not be opened; the chats are kept`);
      return key ? 'saved' : 'unreadable';
    }
    // Chats whose key is gone can never be read again; they are kept until the user starts over.
    return savedFiles().length > 0 ? 'unreadable' : 'saved';
  };

  const ready = async (): Promise<SavedChatsStatus> => {
    if (state !== null) return state;
    try {
      state = (await deps.storeUsable()) && (await secureStoreAvailable(deps.secureStore)) ? await openKey() : 'not_saved';
      if (state === 'saved') dropOldShots();
    } catch (err) {
      console.warn(`${LOG} saved chats could not be opened; chats are kept until the app quits`, { name: errName(err) });
      state = 'not_saved';
    }
    return state;
  };

  const sealed = (chatId: string, line: ChatLine) => `${sealLine(key as Buffer, aadOf(chatId), JSON.stringify(line))}\n`;

  const endTail = (file: string): void => {
    const size = fs.statSync(file).size;
    if (size === 0) return;
    const last = Buffer.alloc(1);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, last, 0, 1, size - 1);
    } finally {
      fs.closeSync(fd);
    }
    if (last[0] !== 0x0a) fs.appendFileSync(file, '\n');
  };

  const writeEvents = async (header: SavedChatHeader, events: readonly Held[]): Promise<void> => {
    key ??= await createLocalKey(deps.secureStore, keyFile());
    const file = chatFile(header.chatId);
    const lines = events
      .map(({ at, event }) => sealed(header.chatId, { k: 'e', at, event: shots.store(key as Buffer, header.chatId, event, at) }))
      .join('');
    if (!exists(file)) {
      fs.appendFileSync(file, sealed(header.chatId, { k: 'h', header }) + lines, { mode: FILE_MODE });
    } else {
      if (!tailChecked.has(header.chatId)) endTail(file);
      fs.appendFileSync(file, lines, { mode: FILE_MODE });
    }
    tailChecked.add(header.chatId);
  };

  const hold = (chatId: string, entry: Held): void => {
    held.set(chatId, [...(held.get(chatId) ?? []), entry]);
  };

  /**
   * Writes the chat's events a failed write left in memory, then these; on a failure all of them wait
   * for the next write. A key that cannot be made means nothing can be saved: chats stay in memory.
   */
  const write = async (header: SavedChatHeader, entries: readonly Held[]): Promise<boolean> => {
    const chatId = header.chatId;
    const waiting = held.get(chatId) ?? [];
    if (key === null) {
      try {
        key = await createLocalKey(deps.secureStore, keyFile());
      } catch (err) {
        console.warn(`${LOG} could not make the saved chats key; chats are kept until the app quits`, { name: errName(err) });
        state = 'not_saved';
        held.set(chatId, [...waiting, ...entries]);
        return false;
      }
    }
    try {
      await writeEvents(header, [...waiting, ...entries]);
      held.delete(chatId);
      return true;
    } catch (err) {
      console.warn(`${LOG} could not save a chat; its events are written with the next one saved`, { name: errName(err) });
      // The failed write may have left a line cut short; the next one starts on a line of its own.
      tailChecked.delete(chatId);
      held.set(chatId, [...waiting, ...entries]);
      return false;
    }
  };

  /** Writes what failed writes left in memory, oldest chat first; stops at the first that fails again. */
  const writeWaiting = async (): Promise<void> => {
    if (state !== 'saved') return;
    for (const chatId of [...held.keys()]) {
      if (!(await write(headers.get(chatId) as SavedChatHeader, []))) return;
    }
  };

  const append = async (chatId: string, event: ChatEvent): Promise<void> => {
    const header = headers.get(chatId);
    if (!header) {
      console.warn(`${LOG} an event came for a chat that was never begun; it is not saved`);
      return;
    }
    const entry = { at: deps.now(), event };
    if ((await ready()) !== 'saved') return hold(chatId, entry);
    if (await write(header, [entry])) await writeWaiting();
  };

  const readDisk = (chatId: string, pictures: boolean): SavedChat | null => {
    if (!key || !exists(chatFile(chatId))) return null;
    let header: SavedChatHeader | null = null;
    const events: ChatEvent[] = [];
    let skipped = 0;
    for (const raw of fs.readFileSync(chatFile(chatId), 'utf8').split('\n')) {
      if (raw === '') continue;
      const text = openLine(key, aadOf(chatId), raw);
      const line = text === null ? null : parseChatLine(text);
      if (line?.k === 'h' && header === null && line.header.chatId === chatId) header = line.header;
      else if (line?.k === 'e') events.push(pictures ? shots.load(key, chatId, line.event) : withoutPictures(line.event));
      else skipped += 1;
    }
    return header && { header, events, skipped };
  };

  const heldChat = (chatId: string): SavedChat | null => {
    const header = headers.get(chatId);
    const events = held.get(chatId);
    return header && events ? { header, events: events.map((h) => h.event), skipped: 0 } : null;
  };

  const readChat = (chatId: string, pictures: boolean): SavedChat | null => {
    const disk = readDisk(chatId, pictures);
    const held = heldChat(chatId);
    const memory = held && !pictures ? { ...held, events: held.events.map(withoutPictures) } : held;
    if (disk && memory) return { ...disk, events: [...disk.events, ...memory.events] };
    return disk ?? memory;
  };

  const read = async (chatId: string, viewerId: string | null, options: ReadOptions = {}): Promise<SavedChat | null> => {
    if (!isChatId(chatId)) return null;
    if ((await ready()) === 'saved') dropOldShots();
    const chat = readChat(chatId, options.pictures !== false);
    if (chat) seenTitle(chatId, titleOf(chat.events));
    return chat && canSee(chat.header, viewerId) ? chat : null;
  };

  const linesOf = (chatId: string, text: string): Array<ChatLine | null> =>
    text.split('\n').map((raw) => {
      const opened = raw === '' ? null : openLine(key as Buffer, aadOf(chatId), raw);
      return opened === null ? null : parseChatLine(opened);
    });

  const eventsOf = (lines: ReadonlyArray<ChatLine | null>): ChatEvent[] => lines.flatMap((l) => (l?.k === 'e' ? [l.event] : []));

  /** Reads a chat file's head, and its end when it is longer: the chat's header, title and whether it was working. */
  const headOf = (chatId: string, size: number): ({ header: SavedChatHeader | null; title: string | null; working: boolean; failed: boolean } & RunOf) => {
    const fd = fs.openSync(chatFile(chatId), 'r');
    let head: string;
    let tail: string | null = null;
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      head = buf.subarray(0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0)).toString('utf8');
      if (size > HEAD_BYTES) {
        const end = Buffer.alloc(TAIL_BYTES);
        const from = Math.max(0, size - TAIL_BYTES);
        // The first line read from the middle is cut short, so it is left out.
        tail = end.subarray(0, fs.readSync(fd, end, 0, TAIL_BYTES, from)).toString('utf8').split('\n').slice(1).join('\n');
      }
    } finally {
      fs.closeSync(fd);
    }
    const lines = linesOf(chatId, head);
    const first = lines[0];
    const header = first?.k === 'h' && first.header.chatId === chatId ? first.header : null;
    const events = eventsOf(lines);
    const last = tail === null ? events : eventsOf(linesOf(chatId, tail));
    const named = [...events, ...last].some((e) => e.type === 'conversation');
    return { header, title: titleOf(events), working: named && workingAtEnd(last), failed: endedInError(last) === true, ...runOf(events) };
  };

  const diskSummaries = (): { chats: SavedChatSummary[]; damaged: number } => {
    if (!key) return { chats: [], damaged: 0 };
    const chats: SavedChatSummary[] = [];
    let damaged = 0;
    for (const name of savedFiles()) {
      const chatId = name.slice(0, -CHAT_EXT.length);
      const { mtimeMs, size } = fs.statSync(chatFile(chatId));
      const known = heads.get(chatId);
      const head = known?.mtimeMs === mtimeMs && known.size === size ? known : { mtimeMs, size, ...headOf(chatId, size) };
      heads.set(chatId, head);
      seenTitle(chatId, head.title);
      if (!head.header) damaged += 1;
      else chats.push({ header: head.header, title: head.title, autoTitled: false, updatedAt: mtimeMs, marks: NO_MARKS, working: head.working, failed: head.failed, scheduleId: head.scheduleId, ranLate: head.ranLate });
    }
    return { chats, damaged };
  };

  const list = async (viewerId: string | null): Promise<ChatList> => {
    if ((await ready()) === 'saved') dropOldShots();
    const { chats, damaged } = diskSummaries();
    const byId = new Map(chats.map((c) => [c.header.chatId, c]));
    for (const [chatId, events] of held) {
      const header = headers.get(chatId) as SavedChatHeader;
      const disk = byId.get(chatId);
      const updatedAt = events[events.length - 1].at;
      // A chat with events held in memory ran in this run of the app, so it is not one a restart stopped.
      byId.set(
        chatId,
        disk
          ? { ...disk, updatedAt: Math.max(disk.updatedAt, updatedAt), working: false, failed: endedInError(events.map((h) => h.event)) ?? disk.failed }
          : { header, title: titleOf(events.map((h) => h.event)), autoTitled: false, updatedAt, marks: NO_MARKS, working: false, failed: endedInError(events.map((h) => h.event)) === true, ...runOf(events.map((h) => h.event)) },
      );
    }
    const visible = [...byId.values()].filter((c) => canSee(c.header, viewerId)).map(withMarks);
    return { chats: visible.sort((a, b) => b.updatedAt - a.updatedAt), damaged };
  };

  /** The sealed marks of a chat as text; null when there are none or they cannot be read, so the chat is listed unmarked. */
  const readMarks = (chatId: string): string | null => {
    if (key === null || !exists(marksFile(chatId))) return null;
    try {
      return openLine(key, marksAadOf(chatId), fs.readFileSync(marksFile(chatId), 'utf8').trim());
    } catch (err) {
      console.warn(`${LOG} how a chat is marked could not be read; it is listed unmarked`, { name: errName(err) });
      return null;
    }
  };

  const marksOf = (chatId: string): KeptMarks => {
    const known = marks.get(chatId);
    if (known) return known;
    const read = parseMarks(readMarks(chatId));
    marks.set(chatId, read);
    return read;
  };

  const withMarks = (summary: SavedChatSummary): SavedChatSummary => {
    const set = marksOf(summary.header.chatId);
    const autoTitled = set.name === null && set.autoName !== null;
    return { ...summary, title: set.name ?? set.autoName ?? summary.title, autoTitled, marks: userMarks(set) };
  };

  /** Marks go to disk only beside a chat saved there; otherwise they are kept with the chat in memory. */
  const writeMarks = (chatId: string, set: KeptMarks): void => {
    if (key === null || !exists(chatFile(chatId))) return;
    try {
      writeAtomic(marksFile(chatId), `${sealLine(key, marksAadOf(chatId), JSON.stringify(set))}\n`);
    } catch (err) {
      console.warn(`${LOG} could not save how a chat is marked; it is kept until the app quits`, { name: errName(err) });
    }
  };

  const mark = async (chatId: string, viewerId: string | null, change: ChatMarksChange): Promise<ChatMarks | null> => {
    if ((await read(chatId, viewerId, { pictures: false })) === null) return null;
    const next = changeMarks(marksOf(chatId), change);
    marks.set(chatId, next);
    writeMarks(chatId, next);
    return userMarks(next);
  };

  const nameAutomatically = async (chatId: string, name: string): Promise<boolean> => {
    if (!isChatId(chatId)) return false;
    await ready();
    if (!headers.has(chatId) && !(key !== null && exists(chatFile(chatId)))) return false;
    const kept = marksOf(chatId);
    if (kept.name !== null || kept.autoName !== null) return false;
    const next = { ...kept, autoName: name };
    marks.set(chatId, next);
    writeMarks(chatId, next);
    return true;
  };

  const remove = async (chatId: string, viewerId: string | null): Promise<boolean> => {
    if ((await read(chatId, viewerId, { pictures: false })) === null) return false;
    fs.rmSync(chatFile(chatId), { force: true });
    fs.rmSync(marksFile(chatId), { force: true });
    shots.remove(chatId);
    marks.delete(chatId);
    firstTitles.delete(chatId);
    heads.delete(chatId);
    held.delete(chatId);
    headers.delete(chatId);
    tailChecked.delete(chatId);
    return true;
  };

  const startOver = async (): Promise<void> => {
    if ((await ready()) !== 'unreadable') return;
    for (const name of savedFiles()) fs.rmSync(path.join(deps.dir(), name), { force: true });
    for (const name of fs.readdirSync(deps.dir()).filter((n) => n.endsWith(MARKS_EXT))) fs.rmSync(path.join(deps.dir(), name), { force: true });
    shots.remove(null);
    fs.rmSync(keyFile(), { force: true });
    key = null;
    state = 'saved';
    tailChecked.clear();
    heads.clear();
    const kept = [...held];
    held.clear();
    for (const [chatId, events] of kept) {
      try {
        await writeEvents(headers.get(chatId) as SavedChatHeader, events);
        const set = marks.get(chatId);
        if (set) writeMarks(chatId, set);
      } catch (err) {
        console.warn(`${LOG} could not save a chat; chats are kept until the app quits`, { name: errName(err) });
        state = 'not_saved';
        held.set(chatId, events);
      }
    }
  };

  const visibleChats = async (viewerId: string | null): Promise<string[]> => (await list(viewerId)).chats.map((c) => c.header.chatId);
  const heldEvents = (chatId: string) => (held.get(chatId) ?? []).map((h) => h.event);

  const screenshotCount = async (viewerId: string | null): Promise<number> => {
    let count = 0;
    for (const chatId of await visibleChats(viewerId)) count += shots.count(chatId) + pictureCount(heldEvents(chatId));
    return count;
  };

  const deleteScreenshots = async (viewerId: string | null): Promise<number> => {
    let removed = 0;
    for (const chatId of await visibleChats(viewerId)) {
      removed += shots.remove(chatId) + pictureCount(heldEvents(chatId));
      const events = held.get(chatId);
      if (events) held.set(chatId, events.map((h) => ({ ...h, event: mapImages(h.event, dropPicture) })));
    }
    return removed;
  };

  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run);
    tail = next.catch(() => undefined);
    return next;
  };

  return {
    status: () => inTurn(ready),
    begin: (header) => {
      headers.set(header.chatId, header);
    },
    append: (chatId, event) => {
      if (event.type === 'user_message' && (firstTitles.get(chatId) ?? null) === null) seenTitle(chatId, titleOf([event]));
      return inTurn(() => append(chatId, event));
    },
    read: (chatId, viewerId, options) => inTurn(() => read(chatId, viewerId, options)),
    list: (viewerId) => inTurn(() => list(viewerId)),
    mark: (chatId, viewerId, change) => inTurn(() => mark(chatId, viewerId, change)),
    nameAutomatically: (chatId, name) => inTurn(() => nameAutomatically(chatId, name)),
    titleNow: (chatId) => {
      // Marks are read from disk only once the key is open, so none are taken for missing while it is not.
      const kept = marks.get(chatId) ?? (key !== null && isChatId(chatId) ? marksOf(chatId) : null);
      return kept?.name ?? kept?.autoName ?? firstTitles.get(chatId) ?? null;
    },
    remove: (chatId, viewerId) => inTurn(() => remove(chatId, viewerId)),
    startOver: () => inTurn(startOver),
    screenshotCount: (viewerId) => inTurn(() => screenshotCount(viewerId)),
    deleteScreenshots: (viewerId) => inTurn(() => deleteScreenshots(viewerId)),
  };
}
