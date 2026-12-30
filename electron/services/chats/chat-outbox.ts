// How a chat's messages leave for its provider: one at a time, claimed at once, so a message on its
// way counts as working and Stop can call it back. A reply's end waits here until the message it
// answers and what the provider was handed meanwhile are settled, then what waits goes next. The queue
// (chat-queue.ts) holds the messages; this knows when one may go.

import type { ChatEvent } from './chat-events.js';
import type { Batch, ChatQueue, Submitted } from './chat-queue.js';
import { splitDetails } from './error-detail.js';
import type { Handover, ProviderChat } from './provider-chat.js';
import { replyStops } from './reply-stops.js';

export type Send = (chat: ProviderChat, stopped: AbortSignal) => Promise<void>;

export interface OutboxDeps {
  readonly queue: ChatQueue;
  /** The provider chat of a chat open here. */
  chatOf(chatId: string): ProviderChat | undefined;
  /** As `chatOf`, opening a quiet chat first; rejects for a chat that is not open. */
  awake(chatId: string): Promise<ProviderChat>;
  /** The chat holds a message of the user; one the agent never got a message in is no chat yet. */
  begun(chatId: string): boolean;
  /** Hands the user's message to the provider, with what it is told ahead of it. */
  deliver(chatId: string, chat: ProviderChat, text: string, stopped: AbortSignal): Promise<void>;
  /** Publishes as the chat's provider would; nothing for a chat that is not open. */
  emit(chatId: string, event: ChatEvent): void;
  /** Told when a message starts on its way, or its send settled. */
  workChanged(): void;
}

/** A message on its way to the provider: the chat counts as working until its send settles. */
interface Going {
  readonly batch: Batch | null;
  readonly stop: AbortController;
  /** The user stopped it, rather than the chat closing under it. */
  cancelled: boolean;
  /** The chat showed the message. */
  shown: boolean;
  /** Settles with the send: whether the provider took the message. */
  started: Promise<boolean>;
}

export const CLOSED = 'This chat was closed.';
export const STOPPED_FIRST = 'The chat was stopped before the message was sent.';
const NOT_SENT = 'Your waiting messages were not sent.';

export class ChatOutbox {
  /** What goes to the agent once the reply that runs has ended. */
  private readonly next = new Map<string, Batch>();
  private readonly going = new Map<string, Going>();
  /** What the provider was handed for the reply that runs, until it says what became of it. */
  private readonly handovers = new Map<string, Batch>();
  /** The end of a reply that came before its own message, or a handover, was settled, and what followed it. */
  private readonly late = new Map<string, ChatEvent[]>();
  /** The chats the user stopped a reply in: the end of that reply shows as Stopped, whatever the provider calls it. */
  private readonly stopping = new Set<string>();

  constructor(private readonly deps: OutboxDeps) {}

  /** Something is on its way or about to go, or a reply's end is held back. */
  isBusy(chatId: string): boolean {
    return this.going.has(chatId) || this.next.has(chatId) || this.late.has(chatId);
  }

  /** Read as a reply's end is published: another message goes out right after it. */
  goesOn(chatId: string): boolean {
    return this.next.has(chatId);
  }

  /**
   * Sends a message to the provider, opening a quiet chat first; the chat works from this call on. A
   * `batch` taken from the queue is settled by it. False when the user stopped it.
   */
  go(chatId: string, text: string, batch: Batch | null = null, send: Send = (chat, stopped) => this.deps.deliver(chatId, chat, text, stopped)): Promise<boolean> {
    const going: Going = { batch, stop: new AbortController(), cancelled: false, shown: false, started: Promise.resolve(false) };
    this.going.set(chatId, going);
    this.deps.workChanged();
    const sending = this.sending(chatId, going, send);
    going.started = sending.catch(() => false);
    return sending;
  }

  private async sending(chatId: string, going: Going, send: Send): Promise<boolean> {
    const { batch } = going;
    const { signal } = going.stop;
    try {
      // Also lets a provider count as free: Codex says a reply ended just before it does.
      const chat = await this.deps.awake(chatId);
      signal.throwIfAborted();
      // Found read as the chat opened, so the agent has it.
      if (batch?.gone) return true;
      // Goes also when the mark cannot be saved, or a full disk would stop the chat; after a crash the user decides.
      batch?.handed();
      await send(chat, signal);
      // The chat closed before it could show the message, so the user would never know it went.
      if (!going.shown && this.deps.chatOf(chatId) !== chat) {
        batch?.unsure();
        return false;
      }
      batch?.sent();
      return true;
    } catch (err) {
      if (going.cancelled) {
        // Stopped before the chat ever began, with nothing sent since: there is no chat to keep the message in.
        if (!this.deps.begun(chatId) && this.deps.queue.isHeld(chatId)) batch?.giveBack();
        else batch?.back();
        return false;
      }
      // The chat may have closed and opened again since, and what waits there now is not this send's to hold.
      if (this.isGoing(chatId, going)) this.deps.queue.hold(chatId);
      batch?.fail(err);
      throw err;
    } finally {
      if (this.isGoing(chatId, going)) {
        this.going.delete(chatId);
        this.deps.workChanged();
        this.advance(chatId);
      }
    }
  }

  private isGoing(chatId: string, going: Going): boolean {
    return this.going.get(chatId) === going;
  }

  /** Sends the batch, and answers the call that brought it. */
  async submit(chatId: string, batch: Batch): Promise<Submitted> {
    // A failure is the batch's to tell.
    await this.go(chatId, batch.text, batch).catch(() => {});
    return batch.answer();
  }

  /** Stops the reply that runs and sends the batch by itself next. Settles once the reply was asked to stop. */
  async goNow(chatId: string, batch: Batch): Promise<Submitted> {
    this.setNext(chatId, batch);
    try {
      await this.stop(chatId);
    } catch (err) {
      // Its reply may have ended all the same, with the message on its way, or the chat closed and holds it.
      if (this.takeNext(chatId, batch)) batch.fail(err);
    }
    return batch.answer();
  }

  /** Sets what goes next, where Stop can take it back; what was to go next waits again. */
  setNext(chatId: string, batch: Batch): void {
    this.next.get(chatId)?.back();
    this.next.set(chatId, batch);
  }

  /** Whether the batch is still the one to go next; it is taken from there. */
  takeNext(chatId: string, batch: Batch): boolean {
    return this.next.get(chatId) === batch && this.next.delete(chatId);
  }

  /** Takes what goes out next, so nothing else goes first: what the user sent now, else all that waits. */
  private pick(chatId: string): void {
    if (this.next.has(chatId)) return;
    const batch = this.deps.queue.claim(chatId);
    if (batch) this.next.set(chatId, batch);
  }

  /** Sends what was picked. */
  launch(chatId: string): void {
    const batch = this.next.get(chatId);
    if (!batch) return;
    this.next.delete(chatId);
    batch.keep();
    const chat = this.deps.chatOf(chatId);
    this.go(chatId, batch.text, batch).catch((err) => {
      if (this.deps.chatOf(chatId) !== chat) return;
      const { text, detail } = splitDetails(err instanceof Error ? err.message : String(err));
      this.deps.emit(chatId, { type: 'turn_ended', outcome: 'error', message: `${NOT_SENT} ${text}`, ...(detail ? { detail } : {}) });
    });
  }

  /** Nothing is on its way any more: the end of its reply is told now, if it came meanwhile, and what waits goes. */
  advance(chatId: string): void {
    this.tellLate(chatId);
    const chat = this.deps.chatOf(chatId);
    if (!chat || chat.running || this.going.has(chatId)) return;
    this.pick(chatId);
    this.launch(chatId);
  }

  /** What waits, given to the provider for the reply that runs; it tells what became of it through `emit`. */
  beginHandover(chatId: string, emit: (event: ChatEvent) => void): Handover | null {
    const busy = this.handovers.has(chatId) || this.going.has(chatId) || this.stopping.has(chatId);
    if (busy || !this.deps.chatOf(chatId)?.running) return null;
    const batch = this.deps.queue.claim(chatId);
    if (!batch) return null;
    // Unmarked, a crash would bring it back as one the agent never had. It goes as the reply ends.
    if (!batch.handed()) {
      batch.back();
      return null;
    }
    this.handovers.set(chatId, batch);
    const settle = (how: () => void, read?: ChatEvent) => {
      if (this.handovers.get(chatId) !== batch) return;
      this.handovers.delete(chatId);
      // Read during the reply, so it is told ahead of an end that waited for this.
      const late = this.takeLate(chatId);
      if (read) emit(read);
      how();
      late.forEach(emit);
    };
    return {
      id: batch.id,
      text: batch.text,
      read: () => settle(() => batch.sent(), { type: 'user_message', text: batch.text, midReply: true, waitingIds: batch.messageIds }),
      notRead: () => settle(() => batch.back()),
      unsure: () => settle(() => batch.unsure()),
    };
  }

  /** Asks the provider about what it may have read before the chat opened again, and shows as read what it has. */
  async lookUp(chatId: string, chat: ProviderChat): Promise<void> {
    if (!chat.holdsMessage) return;
    for (const { handover, messageIds, text } of this.deps.queue.doubts(chatId)) {
      let read: boolean;
      try {
        read = await chat.holdsMessage(handover);
      } catch (err) {
        console.warn('[chats] could not ask the provider for a message; it is asked at the next opening', { name: err instanceof Error ? err.name : 'Error' });
        continue;
      }
      if (this.deps.chatOf(chatId) !== chat) return;
      if (read) this.deps.emit(chatId, { type: 'user_message', text, midReply: true, waitingIds: messageIds });
      this.deps.queue.settleDoubt(chatId, handover, read);
    }
  }

  /** Nobody waits for the provider's word on what it was handed any more. */
  private giveUpHandover(chatId: string): void {
    this.handovers.get(chatId)?.unsure();
    this.handovers.delete(chatId);
    this.tellLate(chatId);
  }

  private tellLate(chatId: string): void {
    for (const event of this.takeLate(chatId)) this.deps.emit(chatId, event);
  }

  private takeLate(chatId: string): ChatEvent[] {
    const late = this.late.get(chatId) ?? [];
    this.late.delete(chatId);
    return late;
  }

  /** Whether the event waits: a reply's end does until what is on its way settled, and all after it does too. */
  holdsBack(chatId: string, event: ChatEvent): boolean {
    const late = this.late.get(chatId);
    if (late) {
      late.push(event);
      return true;
    }
    if (event.type !== 'turn_ended' || !(this.going.has(chatId) || this.handovers.has(chatId))) return false;
    this.late.set(chatId, [event]);
    return true;
  }

  /** The event as the chat shows it. A message that starts a reply is the one on its way: it names the waiting messages it was, and its reply is not stopped. */
  shown(chatId: string, event: ChatEvent): ChatEvent {
    if (event.type !== 'user_message' || event.midReply) return event;
    this.stopping.delete(chatId);
    const going = this.going.get(chatId);
    if (!going) return event;
    going.shown = true;
    const waitingIds = going.batch?.messageIds ?? [];
    return waitingIds.length === 0 ? event : { ...event, waitingIds };
  }

  /** What to save in place of a message of the user, when its words were scrubbed as they were typed: a vault that locked since could no longer hide them. Asked as it is shown, before it leaves the list. */
  savedAs(chatId: string, event: ChatEvent): ChatEvent | null {
    if (event.type !== 'user_message') return null;
    const words = event.midReply ? this.deps.queue.wordsOf(chatId, event.waitingIds ?? []) : (this.going.get(chatId)?.batch ?? null);
    if (words === null || words.text === words.kept) return null;
    return { ...event, text: event.text.includes(words.text) ? event.text.split(words.text).join(words.kept) : words.kept };
  }

  /** Whether the reply that ends is one the user stopped; asked once per reply. */
  wasStopped(chatId: string): boolean {
    return this.stopping.delete(chatId);
  }

  /** The reply is over: after a good end what waits is taken to go next, after an error it is held. */
  replyEnded(chatId: string, outcome: 'done' | 'error'): void {
    if (outcome === 'error' && !this.next.has(chatId)) this.deps.queue.hold(chatId);
    else this.pick(chatId);
  }

  /** Holds what waits, what was picked to go next included. */
  hold(chatId: string): void {
    this.deps.queue.hold(chatId);
    this.next.get(chatId)?.back();
    this.next.delete(chatId);
  }

  /** Stops the reply that runs, calling a message on its way back first. No tool call of it starts to act from here on. */
  stop(chatId: string): Promise<void> {
    return replyStops.during(chatId, () => this.stopping.has(chatId), () => this.stopReply(chatId));
  }

  private async stopReply(chatId: string): Promise<void> {
    const going = this.going.get(chatId);
    if (going) {
      going.cancelled = true;
      going.stop.abort();
      // One the provider took all the same has a reply to stop.
      if (!(await going.started) || this.going.has(chatId)) return;
    }
    const chat = this.deps.chatOf(chatId);
    if (!chat) return;
    if (chat.running) this.stopping.add(chatId);
    try {
      await chat.interrupt();
    } catch (err) {
      this.stopping.delete(chatId);
      throw err;
    }
    // Its reply is over and only a handover holds the chat: Stop frees it.
    if (this.late.has(chatId)) this.giveUpHandover(chatId);
  }

  /** The chat stops being open: what waits is held, and what is on its way does not start. */
  shut(chatId: string): void {
    this.hold(chatId);
    this.going.get(chatId)?.stop.abort(new Error(CLOSED));
    this.going.delete(chatId);
    this.giveUpHandover(chatId);
  }

  /** The provider chat is gone, so no reply of it is left to stop. */
  forget(chatId: string): void {
    this.stopping.delete(chatId);
  }
}
