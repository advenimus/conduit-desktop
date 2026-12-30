// The messages a user sent while a reply ran, per chat, until the agent has them. They live here and
// nowhere else, so the window and a paired phone show and change one list. The chat host says when
// something may go out; this says what goes, and what becomes of it.

import { randomUUID } from 'node:crypto';
import type { WaitingList, WaitingMessage } from './chat-events.js';
import type { KeptWaiting, WaitingStore } from './chat-queue-file.js';

export const WAITING_MAX = 20;
/** Characters of the waiting messages joined, which the agent gets as one message. */
export const WAITING_TEXT_MAX = 100_000;

const TOO_MANY = `${WAITING_MAX} messages are already waiting in this chat. Remove one, or wait until they are sent.`;
const TOO_LONG = 'The waiting messages are too long together. Shorten this one, or wait until they are sent.';
const GONE = 'That message is not waiting any more.';
const NEEDS_EDIT = 'A password was removed from this message. Edit it before sending.';
const ON_ITS_WAY = 'That message is already being sent.';

/** Between two messages that go to the agent as one. */
const BETWEEN = '\n\n';

/** The list for anywhere but this window: each message in its words as they were scrubbed when it was typed. */
export interface SafeWaitingList extends WaitingList {
  /** `masked`: those are not the words the agent gets. */
  readonly messages: readonly (WaitingMessage & { readonly masked?: true })[];
}

/** Words as the agent gets them, and as they are kept. */
export interface TypedWords {
  readonly text: string;
  readonly kept: string;
}

/** What goes to the agent together, as one message; settled once. */
export interface Batch {
  /** A UUID, which a provider can keep as its own id for the message. */
  readonly id: string;
  /** The waiting messages in it, in order; one sent straight to a free chat never waited. */
  readonly messageIds: readonly string[];
  readonly text: string;
  /** `text` as it is kept, for the record. */
  readonly kept: string;
  /** None of its messages is on the list any more. */
  readonly gone: boolean;
  /** The provider is about to get it: from here on, a crash leaves nobody sure whether it did. */
  handed(): void;
  /** The agent has it: its messages leave the list. */
  sent(): void;
  /** The agent never had it: its messages are again as they were. */
  back(): void;
  /** As `back`, without the message the user is sending now: the call that brought it rejects, so it stays in their box. */
  refused(): void;
  /** The call that brought the user's message answers now, so whatever comes of it, the list keeps it. */
  keep(): void;
  /** Nobody can tell whether the agent has it. */
  unsure(): void;
}

/** Messages handed to the provider together that nobody knows were read. */
export interface Doubt {
  readonly handover: string;
  readonly messageIds: readonly string[];
  readonly text: string;
}

interface Entry extends WaitingMessage {
  /** The batch it left with, and its state before. */
  readonly batch: string | null;
  readonly before: 'waiting' | 'unsure';
  /** Sent straight to a free chat: it is on the list only once it has to wait after all. */
  readonly straight: boolean;
  /** Its words as they are kept, taken once: a vault that locks later could no longer scrub them. */
  readonly kept: Pick<KeptWaiting, 'text' | 'masked'>;
  /** What the provider was given it as, or may have been. */
  readonly handover: string | null;
}

interface Waiting {
  readonly held: boolean;
  readonly entries: readonly Entry[];
}

const joined = (messages: readonly { readonly text: string }[]): string => messages.map((m) => m.text).join(BETWEEN);

const NONE: Waiting = { held: false, entries: [] };

/** The list as the user sees it. */
function listOf({ held, entries }: Waiting, midReply: boolean): WaitingList {
  const listed = entries.filter((e) => !(e.straight && e.state === 'sending'));
  return { held: held && listed.length > 0, messages: listed.map(({ id, text, state, needsEdit }) => ({ id, text, state, ...(needsEdit ? { needsEdit } : {}) })), ...(midReply ? { midReply } : {}) };
}

/** The list as it is kept: a message sent straight to a free chat is not, nor is one only picked to go marked as handed over. */
function keptOf({ entries }: Waiting): KeptWaiting[] {
  return entries
    .filter((e) => !(e.straight && e.state === 'sending'))
    .map(({ id, kept, state, before, handover }) => ({
      id,
      ...kept,
      state: state === 'sending' ? (handover === null ? before : 'handed') : state,
      ...(handover === null ? {} : { handover }),
    }));
}

/** Free to go with others: nobody else has it, and its words are the user's. */
const free = (e: Entry): boolean => e.state === 'waiting' && !e.needsEdit;

const sameList = (a: WaitingList, b: WaitingList): boolean =>
  (a.messages.length === 0 || a.midReply === b.midReply) &&
  a.held === b.held && a.messages.length === b.messages.length && a.messages.every((m, i) => m.id === b.messages[i].id && m.state === b.messages[i].state);

export type WaitingListener = (chatId: string, list: WaitingList) => void;

export class ChatQueue {
  private readonly chats = new Map<string, Waiting>();
  private readonly listeners = new Set<WaitingListener>();
  /** The chats whose list is whole here: kept from before, or begun in this run. */
  private readonly loaded = new Set<string>();

  /** The chats whose agent can read what waits during a reply. */
  private readonly midReply = new Set<string>();

  /** Without a store, the lists last as long as the app runs. */
  constructor(private readonly store: WaitingStore | null = null) {}

  /** A chat begun now has nothing kept from before. */
  begin(chatId: string): void {
    this.loaded.add(chatId);
  }

  isLoaded(chatId: string): boolean {
    return this.store === null || this.loaded.has(chatId);
  }

  /** Takes in what was kept of a chat from an earlier run, held; ask before anything else of such a chat. */
  async load(chatId: string): Promise<void> {
    if (this.store === null || this.loaded.has(chatId)) return;
    const kept = await this.store.load(chatId);
    if (this.loaded.has(chatId)) return;
    this.loaded.add(chatId);
    const entries = kept.map(({ id, text, masked, state, handover }): Entry => ({
      id,
      text,
      ...(masked ? { needsEdit: true } : {}),
      state: state === 'waiting' ? 'waiting' : 'unsure',
      batch: null,
      before: 'waiting',
      straight: false,
      kept: { text, ...(masked ? { masked } : {}) },
      handover: handover ?? null,
    }));
    if (entries.length > 0) this.set(chatId, { held: true, entries });
  }

  list(chatId: string): WaitingList {
    return listOf(this.of(chatId), this.midReply.has(chatId));
  }

  safeList(chatId: string): SafeWaitingList {
    const list = this.list(chatId);
    const { entries } = this.of(chatId);
    const messages = list.messages.map((m) => {
      const { text } = entries.find((e) => e.id === m.id)!.kept;
      return text === m.text ? m : { ...m, text, masked: true as const };
    });
    return { ...list, messages };
  }

  /** The words of these messages together, while they are on the list. */
  wordsOf(chatId: string, ids: readonly string[]): TypedWords {
    const messages = this.of(chatId).entries.filter((e) => ids.includes(e.id));
    return { text: joined(messages), kept: joined(messages.map((e) => e.kept)) };
  }

  /** Whether the chat's agent can read what waits during a reply. */
  setMidReply(chatId: string, able: boolean): void {
    const before = this.list(chatId);
    if (able) this.midReply.add(chatId);
    else this.midReply.delete(chatId);
    this.tell(chatId, before);
  }

  /** Whether nothing goes out until the user says so, a message on its way included. */
  isHeld(chatId: string): boolean {
    return this.of(chatId).held;
  }

  /** Told a chat's list each time it changes; returns the stop. */
  onChange(listener: WaitingListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Keeps what waits from going out until the user says so. */
  hold(chatId: string): void {
    if (!this.of(chatId).held) this.set(chatId, { held: true, entries: this.of(chatId).entries });
  }

  /** Adds a message the user sent at the end of the list; held ones are free to go with it. */
  add(chatId: string, text: string): void {
    const entry = this.entry(chatId, text);
    this.set(chatId, { held: false, entries: [...this.of(chatId).entries, entry] });
  }

  /** Takes a waiting message off the list and gives its words back. */
  take(chatId: string, id: string): string {
    const { text } = this.waiting(chatId, id);
    this.change(chatId, (e) => (e.id === id ? null : e));
    return text;
  }

  remove(chatId: string, id: string): void {
    this.take(chatId, id);
  }

  /** The chat was deleted: nothing of what waited stays. */
  forget(chatId: string): void {
    this.set(chatId, NONE);
  }

  /** Every message free to go, in order, as one; null when there is none. */
  claim(chatId: string): Batch | null {
    const { held, entries } = this.of(chatId);
    const going = held ? [] : entries.filter(free);
    return going.length === 0 ? null : this.leave(chatId, { held, entries }, going);
  }

  /** The message the user sends now, with every one that waited or was held ahead of it. */
  claimWith(chatId: string, text: string): Batch {
    // By itself it goes straight to the provider, which has its own limit.
    const { entries: before } = this.of(chatId);
    const own = { ...this.entry(chatId, text, before.length === 0), straight: true };
    const entries = [...before, own];
    return this.leave(chatId, { held: false, entries }, entries.filter(free), own.id);
  }

  /** One waiting message by itself; the others stay as they are. */
  claimOne(chatId: string, id: string): Batch {
    const entry = this.waiting(chatId, id);
    if (entry.needsEdit) throw new Error(NEEDS_EDIT);
    return this.leave(chatId, this.of(chatId), [entry]);
  }

  /** The message the user sends now, by itself; the others stay as they are. `straight`: the chat is free. */
  claimAlone(chatId: string, text: string, straight: boolean): Batch {
    const own = { ...this.entry(chatId, text, true), straight };
    const { held, entries } = this.of(chatId);
    return this.leave(chatId, { held, entries: [...entries, own] }, [own], own.id);
  }

  /** The messages the provider may have read, by what it was given them as. */
  doubts(chatId: string): Doubt[] {
    const doubted = this.of(chatId).entries.filter((e) => e.handover !== null && (e.state === 'unsure' || e.before === 'unsure'));
    return [...new Set(doubted.map((e) => e.handover as string))].map((handover) => {
      const messages = doubted.filter((e) => e.handover === handover);
      return { handover, messageIds: messages.map((e) => e.id), text: joined(messages) };
    });
  }

  /** The provider's word on a doubt: what it has leaves the list, and what it does not have is not asked about again. */
  settleDoubt(chatId: string, handover: string, read: boolean): void {
    this.change(chatId, (e) => (e.handover !== handover ? e : read ? null : { ...e, handover: null }));
  }

  private entry(chatId: string, text: string, anyLength = false): Entry {
    const { entries } = this.of(chatId);
    if (entries.length >= WAITING_MAX) throw new Error(TOO_MANY);
    if (!anyLength && joined([...entries, { text }]).length > WAITING_TEXT_MAX) throw new Error(TOO_LONG);
    return { id: randomUUID(), text, state: 'waiting', batch: null, before: 'waiting', straight: false, kept: this.store?.keep(text) ?? { text }, handover: null };
  }

  /** The message, when the user may still act on it. */
  private waiting(chatId: string, id: string): Entry {
    const entry = this.of(chatId).entries.find((e) => e.id === id);
    if (!entry) throw new Error(GONE);
    if (entry.state === 'sending') throw new Error(ON_ITS_WAY);
    return entry;
  }

  /** `list` as it was with `going` on its way. `sending`: the message the user is sending now. */
  private leave(chatId: string, { held, entries }: Waiting, going: readonly Entry[], sending: string | null = null): Batch {
    let own = sending;
    const batch = randomUUID();
    const inIt = () => this.of(chatId).entries.filter((e) => e.batch === batch);
    const settle = (to: (entry: Entry) => Entry | null) => this.change(chatId, (e) => (e.batch === batch ? to(e) : e));
    const asBefore = (e: Entry): Entry => ({ ...e, state: e.before, batch: null, straight: false, handover: e.handover === batch ? null : e.handover });
    this.set(chatId, { held, entries: entries.map((e) => (going.includes(e) ? { ...e, state: 'sending', batch, before: e.state === 'unsure' ? 'unsure' : 'waiting' } : e)) });
    return {
      id: batch,
      get messageIds() {
        return inIt().filter((e) => !e.straight).map((e) => e.id);
      },
      get gone() {
        return inIt().length === 0;
      },
      text: joined(going),
      kept: joined(going.map((e) => e.kept)),
      handed: () => settle((e) => ({ ...e, handover: batch })),
      sent: () => settle(() => null),
      back: () => settle(asBefore),
      refused: () => settle((e) => (e.id === own ? null : asBefore(e))),
      keep: () => {
        own = null;
        this.change(chatId, (e) => (e.batch === batch ? { ...e, straight: false } : e));
      },
      unsure: () => settle((e) => ({ ...e, state: 'unsure', straight: false })),
    };
  }

  /** Changes each message of the list; null drops it. */
  private change(chatId: string, to: (entry: Entry) => Entry | null): void {
    this.set(chatId, { held: this.of(chatId).held, entries: this.of(chatId).entries.flatMap((e) => to(e) ?? []) });
  }

  private of(chatId: string): Waiting {
    return this.chats.get(chatId) ?? NONE;
  }

  /** A list with nothing in it is not held. */
  private set(chatId: string, waiting: Waiting): void {
    const before = this.list(chatId);
    const keptBefore = JSON.stringify(keptOf(this.of(chatId)));
    if (waiting.entries.length === 0) this.chats.delete(chatId);
    else this.chats.set(chatId, waiting);
    if (this.store) {
      const kept = keptOf(this.of(chatId));
      if (JSON.stringify(kept) !== keptBefore) this.store.save(chatId, kept);
    }
    this.tell(chatId, before);
  }

  private tell(chatId: string, before: WaitingList): void {
    const list = this.list(chatId);
    if (sameList(before, list)) return;
    for (const listener of [...this.listeners]) {
      try {
        listener(chatId, list);
      } catch (err) {
        console.warn('[chats] a waiting messages listener failed', { name: err instanceof Error ? err.name : 'Error' });
      }
    }
  }
}
