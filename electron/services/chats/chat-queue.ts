// The messages a user sent while a reply ran, per chat, until the agent has them. They live here and
// nowhere else, so the window and a paired phone show and change one list. The chat host says when
// something may go out; this says what goes, and what becomes of it.

import { randomUUID } from 'node:crypto';
import { WAITING_GONE, WAITING_ON_ITS_WAY, type WaitingList, type WaitingMessage } from './chat-events.js';
import type { KeptWaiting, WaitingStore } from './chat-queue-file.js';
import { TypedWords } from './typed-words.js';

export const WAITING_MAX = 20;
/** Characters of the waiting messages joined, which the agent gets as one message. */
export const WAITING_TEXT_MAX = 100_000;

const TOO_MANY = `${WAITING_MAX} messages are already waiting in this chat. Remove one, or wait until they are sent.`;
const TOO_LONG = 'The waiting messages are too long together. Shorten this one, or wait until they are sent.';
const NEEDS_EDIT = 'A password was removed from this message. Edit it before sending.';

/** Between two messages that go to the agent as one. */
const BETWEEN = '\n\n';

/** The list for anywhere but this window: each message in its words as they were scrubbed when it was typed. */
export interface SafeWaitingList extends WaitingList {
  /** `masked`: those are not the words the agent gets. */
  readonly messages: readonly (WaitingMessage & { readonly masked?: true })[];
}

/** Words as the agent gets them, and as they are kept. */
export interface SaidWords {
  readonly text: string;
  readonly kept: string;
}

/** What Send now sends: a waiting message, or words just typed. */
export type SendNow = { readonly id: string } | { readonly words: TypedWords };

/**
 * What became of words the user sent. 'sent': the agent has them. 'waiting': they are on the chat's
 * list, held or not. 'stopped': the user stopped a chat that never began, so they are kept nowhere and
 * belong back in the box.
 */
export interface Submitted {
  readonly outcome: 'sent' | 'waiting' | 'stopped';
}

/**
 * What goes to the agent together, as one message; settled once. The user's words are in one place at
 * any time: `fail` and `giveBack` alone take the words of the call that is still open off the list, and
 * they set what that call answers in the same step. So a call answers with `answer`, never by itself.
 */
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
  /** Takes along every message free to go, in the order of the list; throws when it is too much with those that came before it. */
  takeFree(): void;
  /** The provider is about to get it: from here on, a crash leaves nobody sure whether it did. False when that could not be saved. */
  handed(): boolean;
  /** The agent has it: its messages leave the list. */
  sent(): void;
  /** The agent never had it: its messages are again as they were. */
  back(): void;
  /** Nobody can tell whether the agent has it. */
  unsure(): void;
  /**
   * It did not go, for this reason: as `back`, but the open call rejects with it, and its words go back
   * with the caller. `alone`: only those, as the chat was opened again since and the rest is on its list as unsure.
   */
  fail(reason: unknown, alone?: boolean): void;
  /** As `fail`, for a chat that never began and that the user stopped: the open call answers 'stopped'. */
  giveBack(): void;
  /** The call answers now, so whatever comes of its words, the list keeps them. */
  keep(): void;
  /** What the call that brought the batch answers, or throws. */
  answer(): Submitted;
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
  /** Why it left the list, noted for the call that brought it. */
  readonly leaves: { why: 'agent' | 'user' | 'forgotten' | null };
}

/** Takes a message off the list, noting why. */
function leftFor(why: 'agent' | 'user' | 'forgotten', entry: Entry): null {
  entry.leaves.why = why;
  return null;
}

interface Waiting {
  readonly held: boolean;
  readonly entries: readonly Entry[];
}

const fits = (others: readonly Entry[], text: string): boolean => others.length < WAITING_MAX && joined([...others, { text }]).length <= WAITING_TEXT_MAX;

/** Refuses a message that is too much with `others`: those it waits among, or goes with. */
function mustFit(others: readonly Entry[], text: string): void {
  if (!fits(others, text)) throw new Error(others.length >= WAITING_MAX ? TOO_MANY : TOO_LONG);
}

const joined = (messages: readonly { readonly text: string }[]): string => messages.map((m) => m.text).join(BETWEEN);

const NONE: Waiting = { held: false, entries: [] };

/** The list as the user sees it: on hold also when nothing on it could go by itself. */
function listOf({ held, entries }: Waiting, midReply: boolean): WaitingList {
  const listed = entries.filter((e) => !(e.straight && e.state === 'sending'));
  const stays = held || !listed.some((e) => free(e) || e.state === 'sending');
  return { held: stays && listed.length > 0, messages: listed.map(({ id, text, state, needsEdit }) => ({ id, text, state, ...(needsEdit ? { needsEdit } : {}) })), ...(midReply ? { midReply } : {}) };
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
  constructor(
    private readonly store: WaitingStore | null = null,
    /** Told once of a chat whose kept messages were damaged. */
    private readonly onLost: (chatId: string) => void = () => {},
  ) {}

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
    if (kept === null) this.onLost(chatId);
    const entries = (kept ?? []).map(({ id, text, masked, state, handover }): Entry => ({
      id,
      text,
      ...(masked ? { needsEdit: true } : {}),
      state: state === 'waiting' ? 'waiting' : 'unsure',
      batch: null,
      before: 'waiting',
      straight: false,
      kept: { text, ...(masked ? { masked } : {}) },
      handover: handover ?? null,
      leaves: { why: null },
    }));
    // What came while they were read stands behind them, and says whether they go with it.
    const { held, entries: since } = this.of(chatId);
    if (entries.length > 0) this.set(chatId, { held: since.length === 0 || held, entries: [...entries, ...since] });
    else if (since.length > 0) this.save(chatId);
  }

  /** Words the user sent now, with their copy to keep. */
  typed(text: string): TypedWords {
    return new TypedWords(text, (words) => this.store?.keep(words) ?? { text: words });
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
  wordsOf(chatId: string, ids: readonly string[]): SaidWords {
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

  /** Something waits that would go by itself. */
  isFree(chatId: string): boolean {
    const { held, entries } = this.of(chatId);
    return !held && entries.some(free);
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

  /** Adds a message the user sent at the end of the list; held ones are free to go with it. Returns its id. */
  add(chatId: string, words: TypedWords): string {
    const entry = this.entry(words, this.of(chatId).entries, false);
    this.set(chatId, { held: false, entries: [...this.of(chatId).entries, entry] });
    return entry.id;
  }

  /** Takes a waiting message off the list and gives its words back. */
  take(chatId: string, id: string): string {
    const { text } = this.waiting(chatId, id);
    this.change(chatId, (e) => (e.id === id ? leftFor('user', e) : e));
    return text;
  }

  /** Takes the message off the list, unless it left or is on its way. */
  drop(chatId: string, id: string): void {
    this.change(chatId, (e) => (e.id === id && e.batch === null ? leftFor('user', e) : e));
  }

  remove(chatId: string, id: string): void {
    this.take(chatId, id);
  }

  /** The chat was deleted: nothing of what waited stays. */
  forget(chatId: string): void {
    this.change(chatId, (e) => leftFor('forgotten', e));
  }

  /** Every message free to go, in order, as one; null when there is none. */
  claim(chatId: string): Batch | null {
    const { held, entries } = this.of(chatId);
    const going = held ? [] : entries.filter(free);
    return going.length === 0 ? null : this.leave(chatId, { held, entries }, going);
  }

  /** The message the user sends now, with every one that waited or was held ahead of it. */
  claimWith(chatId: string, words: TypedWords): Batch {
    const { entries: before } = this.of(chatId);
    const ahead = before.filter(free);
    if (ahead.length > 0) mustFit(ahead, words.text);
    const own = { ...this.entry(words, []), straight: true };
    return this.leave(chatId, { held: false, entries: [...before, own] }, [...ahead, own], own);
  }

  /**
   * The words a chat opens with, on the list from the moment they came, so what comes after them stands
   * behind them. A `message` frees what is held, to go with it; one sent `alone` leaves it as it is.
   */
  arrive(chatId: string, words: TypedWords, as: 'message' | 'alone'): Batch {
    const { held, entries } = this.of(chatId);
    const own = { ...this.entry(words, []), straight: true };
    const stays = as === 'alone' && (held || !this.isLoaded(chatId));
    return this.leave(chatId, { held: stays, entries: [...entries, own] }, [own], own);
  }

  /** What the user sends now. `free`: the chat is, so typed words go straight out. */
  claimNow(chatId: string, what: SendNow, free: boolean): Batch {
    return 'id' in what ? this.claimOne(chatId, what.id) : this.claimAlone(chatId, what.words, free);
  }

  /** One waiting message by itself; the others stay as they are. */
  claimOne(chatId: string, id: string): Batch {
    const entry = this.waiting(chatId, id);
    if (entry.needsEdit) throw new Error(NEEDS_EDIT);
    return this.leave(chatId, this.of(chatId), [entry]);
  }

  /** The message the user sends now, by itself; the others stay as they are. `free`: the chat is. */
  claimAlone(chatId: string, words: TypedWords, free: boolean): Batch {
    if (free) return this.arrive(chatId, words, 'alone');
    const { held, entries } = this.of(chatId);
    // The words of the others do not go with it, but it waits among them.
    const own = this.entry(words, entries, true);
    return this.leave(chatId, { held, entries: [...entries, own] }, [own], own);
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
    this.change(chatId, (e) => (e.handover !== handover ? e : read ? leftFor('agent', e) : { ...e, handover: null }));
  }

  /** A new message, unless it is too much with `others`: those it waits among, or goes with. */
  private entry({ text, kept }: TypedWords, others: readonly Entry[], anyLength = others.length === 0): Entry {
    if (!anyLength) mustFit(others, text);
    else if (others.length >= WAITING_MAX) throw new Error(TOO_MANY);
    return { id: randomUUID(), text, state: 'waiting', batch: null, before: 'waiting', straight: false, kept, handover: null, leaves: { why: null } };
  }

  /** The message, when the user may still act on it. */
  private waiting(chatId: string, id: string): Entry {
    const entry = this.of(chatId).entries.find((e) => e.id === id);
    if (!entry) throw new Error(WAITING_GONE);
    if (entry.state === 'sending') throw new Error(WAITING_ON_ITS_WAY);
    return entry;
  }

  /** `list` as it was with `going` on its way. `own`: the message the user is sending now, whose call is open. */
  private leave(chatId: string, { held, entries }: Waiting, going: readonly Entry[], own: Entry | null = null): Batch {
    const batch = randomUUID();
    let members = going;
    let open = true;
    let answer: { readonly error: unknown } | Submitted | null = null;
    const inIt = () => this.of(chatId).entries.filter((e) => e.batch === batch);
    const settle = (to: (entry: Entry) => Entry | null) => this.change(chatId, (e) => (e.batch === batch ? to(e) : e));
    const asBefore = (e: Entry): Entry => ({ ...e, state: e.before, batch: null, straight: false, handover: e.handover === batch ? null : e.handover });
    /** The batch is over; the open call's own words leave the list when they are not on their way with another. */
    const end = (as: { readonly error: unknown } | Submitted, alone = false): void => {
      const theirs = (e: Entry) => open && e.id === own?.id && (e.batch === batch || (e.batch === null && e.state === 'waiting'));
      const taken = this.of(chatId).entries.some(theirs) || own?.leaves.why === 'forgotten';
      if (open && (own === null || taken)) answer ??= as;
      this.change(chatId, (e) => (theirs(e) ? null : e.batch === batch && !alone ? asBefore(e) : e));
    };
    const leaving = (e: Entry): Entry => ({ ...e, state: 'sending', batch, before: e.state === 'unsure' ? 'unsure' : 'waiting' });
    this.set(chatId, { held, entries: entries.map((e) => (going.includes(e) ? leaving(e) : e)) });
    return {
      id: batch,
      get messageIds() {
        return inIt().filter((e) => !e.straight).map((e) => e.id);
      },
      get gone() {
        return inIt().length === 0;
      },
      get text() {
        return joined(members);
      },
      get kept() {
        return joined(members.map((e) => e.kept));
      },
      takeFree: () => {
        const { entries: now } = this.of(chatId);
        const at = now.findIndex((e) => e.id === own?.id);
        const first = now.filter((e, i) => e.batch === batch || (i < at && free(e)));
        if (own && first.some(free)) mustFit(first.filter((e) => e.id !== own.id), own.text);
        const taken = [...first];
        for (const later of now.slice(at + 1).filter(free)) {
          if (!fits(taken, later.text)) break;
          taken.push(later);
        }
        if (taken.length === members.length) return;
        members = now.filter((e) => taken.includes(e));
        this.change(chatId, (e) => (e.batch !== batch && taken.includes(e) ? leaving(e) : e));
      },
      handed: () => settle((e) => ({ ...e, handover: batch })),
      sent: () => {
        settle((e) => leftFor('agent', e));
      },
      back: () => settle(asBefore),
      unsure: () => settle((e) => ({ ...e, state: 'unsure', straight: false })),
      fail: (error, alone) => end({ error }, alone),
      giveBack: () => end({ outcome: 'stopped' }),
      keep: () => {
        open = false;
        settle((e) => ({ ...e, straight: false }));
      },
      answer: () => {
        open = false;
        if (answer !== null && 'error' in answer) throw answer.error;
        if (answer !== null) return answer;
        if (own !== null) return { outcome: own.leaves.why === 'agent' ? 'sent' : 'waiting' };
        return { outcome: this.of(chatId).entries.some((e) => members.some((m) => m.id === e.id)) ? 'waiting' : 'sent' };
      },
    };
  }

  /** Changes each message of the list; null drops it. False when the list could not be saved. */
  private change(chatId: string, to: (entry: Entry) => Entry | null): boolean {
    return this.set(chatId, { held: this.of(chatId).held, entries: this.of(chatId).entries.flatMap((e) => to(e) ?? []) });
  }

  private of(chatId: string): Waiting {
    return this.chats.get(chatId) ?? NONE;
  }

  /** A list with nothing in it is not held. False when the list could not be saved. */
  private set(chatId: string, waiting: Waiting): boolean {
    const before = this.list(chatId);
    let saved = true;
    const keptBefore = JSON.stringify(keptOf(this.of(chatId)));
    if (waiting.entries.length === 0) this.chats.delete(chatId);
    else this.chats.set(chatId, waiting);
    if (this.store) {
      const kept = keptOf(this.of(chatId));
      if (JSON.stringify(kept) !== keptBefore) saved = this.save(chatId);
    }
    this.tell(chatId, before);
    return saved;
  }

  /** Not before the kept ones are read: they are not on the list yet, and would be taken for gone. */
  private save(chatId: string): boolean {
    return !this.store || !this.loaded.has(chatId) || this.store.save(chatId, keptOf(this.of(chatId)));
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
