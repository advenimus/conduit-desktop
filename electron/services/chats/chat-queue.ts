// The messages a user sent while a reply ran, per chat, until the agent has them. They live here and
// nowhere else, so the window and a paired phone show and change one list. The chat host says when
// something may go out; this says what goes, and what becomes of it.

import { randomUUID } from 'node:crypto';
import type { WaitingList, WaitingMessage } from './chat-events.js';

export const WAITING_MAX = 20;
/** Characters of the waiting messages joined, which the agent gets as one message. */
export const WAITING_TEXT_MAX = 100_000;

const TOO_MANY = `${WAITING_MAX} messages are already waiting in this chat. Remove one, or wait until they are sent.`;
const TOO_LONG = 'The waiting messages are too long together. Shorten this one, or wait until they are sent.';
const GONE = 'That message is not waiting any more.';
const ON_ITS_WAY = 'That message is already being sent.';

/** Between two messages that go to the agent as one. */
const BETWEEN = '\n\n';

/** What goes to the agent together, as one message; settled once. */
export interface Batch {
  /** A UUID, which a provider can keep as its own id for the message. */
  readonly id: string;
  /** The messages in it, in order. */
  readonly messageIds: readonly string[];
  readonly text: string;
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

interface Entry extends WaitingMessage {
  /** The batch it left with, and its state before. */
  readonly batch: string | null;
  readonly before: 'waiting' | 'unsure';
  /** Sent straight to a free chat: it is on the list only once it has to wait after all. */
  readonly straight: boolean;
}

interface Waiting {
  readonly held: boolean;
  readonly entries: readonly Entry[];
}

const joined = (messages: readonly { readonly text: string }[]): string => messages.map((m) => m.text).join(BETWEEN);

const NONE: Waiting = { held: false, entries: [] };

/** The list as the user sees it. */
function listOf({ held, entries }: Waiting): WaitingList {
  const listed = entries.filter((e) => !(e.straight && e.state === 'sending'));
  return { held: held && listed.length > 0, messages: listed.map(({ id, text, state }) => ({ id, text, state })) };
}

const sameList = (a: WaitingList, b: WaitingList): boolean =>
  a.held === b.held && a.messages.length === b.messages.length && a.messages.every((m, i) => m.id === b.messages[i].id && m.state === b.messages[i].state);

export type WaitingListener = (chatId: string, list: WaitingList) => void;

export class ChatQueue {
  private readonly chats = new Map<string, Waiting>();
  private readonly listeners = new Set<WaitingListener>();

  list(chatId: string): WaitingList {
    return listOf(this.of(chatId));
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
    const going = held ? [] : entries.filter((e) => e.state === 'waiting');
    return going.length === 0 ? null : this.leave(chatId, { held, entries }, going);
  }

  /** The message the user sends now, with every one that waited or was held ahead of it. */
  claimWith(chatId: string, text: string): Batch {
    // By itself it goes straight to the provider, which has its own limit.
    const { entries: before } = this.of(chatId);
    const own = { ...this.entry(chatId, text, before.length === 0), straight: true };
    const entries = [...before, own];
    return this.leave(chatId, { held: false, entries }, entries.filter((e) => e.state === 'waiting'), own.id);
  }

  /** One waiting message by itself; the others stay as they are. */
  claimOne(chatId: string, id: string): Batch {
    return this.leave(chatId, this.of(chatId), [this.waiting(chatId, id)]);
  }

  /** The message the user sends now, by itself; the others stay as they are. `straight`: the chat is free. */
  claimAlone(chatId: string, text: string, straight: boolean): Batch {
    const own = { ...this.entry(chatId, text, true), straight };
    const { held, entries } = this.of(chatId);
    return this.leave(chatId, { held, entries: [...entries, own] }, [own], own.id);
  }

  private entry(chatId: string, text: string, anyLength = false): Entry {
    const { entries } = this.of(chatId);
    if (entries.length >= WAITING_MAX) throw new Error(TOO_MANY);
    if (!anyLength && joined([...entries, { text }]).length > WAITING_TEXT_MAX) throw new Error(TOO_LONG);
    return { id: randomUUID(), text, state: 'waiting', batch: null, before: 'waiting', straight: false };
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
    const settle = (to: (entry: Entry) => Entry | null) => this.change(chatId, (e) => (e.batch === batch ? to(e) : e));
    const asBefore = (e: Entry): Entry => ({ ...e, state: e.before, batch: null });
    this.set(chatId, { held, entries: entries.map((e) => (going.includes(e) ? { ...e, state: 'sending', batch, before: e.state === 'unsure' ? 'unsure' : 'waiting' } : e)) });
    return {
      id: batch,
      messageIds: going.map((e) => e.id),
      text: joined(going),
      sent: () => settle(() => null),
      back: () => settle(asBefore),
      refused: () => settle((e) => (e.id === own ? null : asBefore(e))),
      keep: () => {
        own = null;
        this.change(chatId, (e) => (e.batch === batch ? { ...e, straight: false } : e));
      },
      unsure: () => settle((e) => ({ ...e, state: 'unsure' })),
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
    if (waiting.entries.length === 0) this.chats.delete(chatId);
    else this.chats.set(chatId, waiting);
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
