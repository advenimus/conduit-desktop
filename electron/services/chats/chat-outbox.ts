// How a chat's messages leave for its provider: one at a time, claimed at once, so a message on its
// way counts as working and Stop can call it back. A reply's end waits here until the message it
// answers and what the provider was handed meanwhile are settled, then what waits goes next. The queue
// (chat-queue.ts) holds the messages; this knows when one may go.

import type { ChatCarryOn, Unfinished } from './chat-carry-on.js';
import type { ChatEvent } from './chat-events.js';
import type { Batch, ChatQueue, Submitted } from './chat-queue.js';
import { splitDetails } from './error-detail.js';
import type { Handover, ProviderChat } from './provider-chat.js';
import { unlessStopped } from './provider-waits.js';
import { replyStops } from './reply-stops.js';

export interface OutboxDeps {
  readonly queue: ChatQueue;
  readonly carrying: Pick<ChatCarryOn, 'ask' | 'tell'>;
  /** The provider chat of a chat open here. */
  chatOf(chatId: string): ProviderChat | undefined;
  /** As `chatOf`, opening a quiet chat first; rejects for a chat that is not open. */
  awake(chatId: string): Promise<ProviderChat>;
  /** The chat is open here, quiet or on its way to open. */
  isHere(chatId: string): boolean;
  /** The chat holds a message of the user; one the agent never got a message in is no chat yet. */
  begun(chatId: string): boolean;
  /** Hands the user's message to the provider, with what it is told ahead of it. */
  deliver(chatId: string, chat: ProviderChat, text: string, stopped: AbortSignal): Promise<void>;
  /** Tells something in the chat, as its provider would; a quiet chat is told too. */
  emit(chatId: string, event: ChatEvent): void;
  /** Told when a message starts on its way, or its send settled. */
  workChanged(): void;
  /** The chat has no reply running and nothing on its way: its process may stop after a while. */
  idle(chatId: string): void;
}

/** A message on its way to the provider: the chat counts as working until its send settles. */
interface Going {
  /** Null: the agent of a paused chat is told to carry on, with no words of the user. */
  readonly batch: Batch | null;
  readonly stop: AbortController;
  /** The user stopped it, rather than the chat closing under it. */
  cancelled: boolean;
  /** Whose it is: a caller's, one who sees no list and gets the words back on a Stop, or nobody's, so the chat tells when it did not go. */
  readonly from: 'caller' | 'caller_without_list' | 'list';
  /** The user is asked again first, which can take as long as they like: the caller has its answer meanwhile. */
  asking: boolean;
  carriesOn: boolean;
  /** The provider was about to get it. */
  handed: boolean;
  /** The chat showed the message. */
  shown: boolean;
  /** Settles with the send: whether the provider took the message. */
  started: Promise<boolean>;
}

/**
 * One opening of a chat, from its first step until the chat closes. What is on its way belongs to one,
 * and closing settles all of it. A chat can be open again before the old provider has answered, so
 * whatever waited for something holds its run, and does nothing to the chat once that is `over`.
 */
export interface ChatRun {
  readonly chatId: string;
  /** Why the chat closed; null while it is open. */
  over: string | null;
  /** Aborted as it closes, for what would wait for an answer nobody needs any more. */
  readonly closed: AbortController;
  /** What goes to the agent once the reply that runs has ended. */
  next: Batch | null;
  going: Going | null;
  /** What the provider was handed for the reply that runs, until it says what became of it. */
  handover: Batch | null;
  /** The end of a reply that came before its own message, or a handover, was settled, and what followed it. */
  late: ChatEvent[] | null;
  /** The user stopped the reply: its end shows as Stopped, whatever the provider calls it. */
  stopping: boolean;
  /** The chat was paused, and its agent is told so with the next message the user lets go. */
  unfinished: Unfinished | null;
  /** The user asked the chat to go on, and did not stop it since: a paused one is told so with no words of theirs. */
  goesOn: boolean;
}

export const CLOSED = 'This chat was closed.';
export const STOPPED_FIRST = 'The chat was stopped before the message was sent.';
export const STOPPED_NOTE = 'Stopped';
const NOT_SENT = 'Your waiting messages were not sent.';

const wordsOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class ChatOutbox {
  private readonly runs = new Map<string, ChatRun>();

  constructor(private readonly deps: OutboxDeps) {}

  /** The chat's run, which starts with the first step that asks for it. */
  runOf(chatId: string): ChatRun {
    const run = this.runs.get(chatId) ?? { chatId, over: null, closed: new AbortController(), next: null, going: null, handover: null, late: null, stopping: false, unfinished: null, goesOn: false };
    this.runs.set(chatId, run);
    return run;
  }

  /** Something is on its way or about to go, or a reply's end is held back. */
  isBusy(chatId: string): boolean {
    const run = this.runs.get(chatId);
    return run !== undefined && (run.next !== null || run.late !== null || (run.going !== null && !run.going.asking));
  }

  /** The user is asked again what waited when the chat was paused. */
  isAsking(chatId: string): boolean {
    return this.runs.get(chatId)?.going?.asking === true;
  }

  /** Read as a reply's end is published: another message goes out right after it. */
  goesOn(chatId: string): boolean {
    return (this.runs.get(chatId)?.next ?? null) !== null;
  }

  /**
   * Sends the batch, opening a quiet chat first, and answers the call that brought it; the chat works
   * from this call on. `refusedByStop`: a Stop rejects the call, instead of keeping the words on the list.
   */
  async submit(chatId: string, batch: Batch, { refusedByStop = false } = {}): Promise<Submitted> {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    // A failure is the batch's to tell.
    await Promise.race([this.go(this.runOf(chatId), batch, refusedByStop ? 'caller_without_list' : 'caller', answer).catch(() => {}), answered]);
    return batch.answer();
  }

  /** Tells the agent of a paused chat to carry on, with no words of the user. */
  carryOn(chatId: string): void {
    void this.go(this.runOf(chatId), null, 'list').catch(() => {});
  }

  /** `answer`: called when the user is asked first, so the caller is not kept waiting. */
  private go(run: ChatRun, batch: Batch | null, from: Going['from'], answer: () => void = () => {}): Promise<boolean> {
    const going: Going = { batch, stop: new AbortController(), cancelled: false, from, asking: false, carriesOn: false, handed: false, shown: false, started: Promise.resolve(false) };
    run.going = going;
    this.deps.workChanged();
    const sending = this.sending(run, going, answer);
    going.started = sending.catch(() => false);
    return sending;
  }

  private async sending(run: ChatRun, going: Going, answer: () => void): Promise<boolean> {
    const { chatId } = run;
    const { batch } = going;
    let failure: unknown = null;
    try {
      // Also lets a provider count as free: Codex says a reply ended just before it does.
      const chat = await this.deps.awake(chatId);
      going.stop.signal.throwIfAborted();
      // Found read as the chat opened, so the agent has it.
      if (batch?.gone) return true;
      if (run.unfinished) await this.tellToCarryOn(run, run.unfinished, going, chat, answer);
      else if (batch) {
        this.handOver(going);
        await this.deps.deliver(chatId, chat, batch.text, going.stop.signal);
      }
      // Closing settled it already: nobody can tell of one the chat could not show.
      if (run.over === null) batch?.sent();
      return true;
    } catch (err) {
      failure = err;
      return this.didNotGo(run, going, err);
    } finally {
      if (run.going === going) this.settled(run, failure);
    }
  }

  private handOver(going: Going): void {
    // Goes also when the mark cannot be saved, or a full disk would stop the chat; after a crash the user decides.
    going.batch?.handed();
    going.handed = true;
  }

  private async tellToCarryOn(run: ChatRun, unfinished: Unfinished, going: Going, chat: ProviderChat, answer: () => void): Promise<void> {
    const { signal } = going.stop;
    going.carriesOn = true;
    going.asking = true;
    going.batch?.keep();
    answer();
    const asked = await unlessStopped(this.deps.carrying.ask(run.chatId, unfinished, signal), signal);
    // Answered in the moment the chat closed or was stopped, it still tells the agent nothing.
    signal.throwIfAborted();
    if (!asked) throw new Error(STOPPED_FIRST);
    going.asking = false;
    this.handOver(going);
    await this.deps.carrying.tell(run.chatId, chat, unfinished, going.batch?.text ?? null, signal);
  }

  /** The provider never got it. False when the user stopped it; else throws why. */
  private didNotGo(run: ChatRun, going: Going, err: unknown): boolean {
    const { chatId, over } = run;
    const { batch } = going;
    // What closing marked as unsure is known now, unless the chat is open again: then the rest of it stays put.
    const reopened = over !== null && this.runs.has(chatId);
    if (going.cancelled && going.from !== 'caller_without_list') {
      // Stopped before the chat ever began, with nothing sent since: there is no chat to keep the message in.
      if (!this.deps.begun(chatId) && this.deps.queue.isHeld(chatId)) batch?.giveBack();
      else if (!reopened) batch?.back();
      if (going.carriesOn && over === null) this.deps.emit(chatId, { type: 'notice', text: STOPPED_NOTE });
      return false;
    }
    if (over === null) this.deps.queue.hold(chatId);
    batch?.fail(going.cancelled ? new Error(STOPPED_FIRST) : err, reopened);
    if (going.carriesOn && over === null) this.deps.emit(chatId, { type: 'notice', text: wordsOf(err) });
    else if (going.from === 'list' && over === null) this.tellNotSent(chatId, err);
    if (going.carriesOn || going.cancelled) return false;
    throw err;
  }

  /** Nothing is on its way any more: what is next goes, or is held when the chat could not open for it. */
  private settled(run: ChatRun, failure: unknown): void {
    const { chatId } = run;
    const carried = run.going?.carriesOn === true;
    run.going = null;
    this.deps.workChanged();
    if (this.deps.chatOf(chatId)) {
      if (carried && failure !== null) this.deps.idle(chatId);
      this.advance(chatId);
      return;
    }
    const waited = run.next !== null || this.deps.queue.isFree(chatId);
    run.stopping = false;
    this.hold(chatId);
    if (waited) this.tellNotSent(chatId, failure);
    if (!this.deps.isHere(chatId)) this.runs.delete(chatId);
  }

  tell(chatId: string, event: ChatEvent): void {
    this.deps.emit(chatId, event);
  }

  private tellNotSent(chatId: string, why: unknown): void {
    const { text, detail } = splitDetails(wordsOf(why));
    this.deps.emit(chatId, { type: 'turn_ended', outcome: 'error', message: `${NOT_SENT} ${text}`, ...(detail ? { detail } : {}) });
  }

  /** Stops the reply that runs and sends the batch by itself next. Settles once the reply was asked to stop. */
  async goNow(chatId: string, batch: Batch): Promise<Submitted> {
    this.setNext(chatId, batch);
    try {
      await this.endReply(chatId);
    } catch (err) {
      // Its reply may have ended all the same, with the message on its way, or the chat closed and holds it.
      if (this.takeNext(chatId, batch)) batch.fail(err);
    }
    return batch.answer();
  }

  /** Sets what goes next, where Stop can take it back; what was to go next waits again. */
  setNext(chatId: string, batch: Batch): void {
    const run = this.runOf(chatId);
    run.next?.back();
    run.next = batch;
  }

  /** Lets everything free to go along with the batch, when it is still the one to go next. */
  takeFree(chatId: string, batch: Batch | null): void {
    const next = this.runs.get(chatId)?.next;
    if (next && next === batch) next.takeFree();
  }

  /** Whether the batch is still the one to go next; it is taken from there. */
  takeNext(chatId: string, batch: Batch): boolean {
    const run = this.runs.get(chatId);
    if (run?.next !== batch) return false;
    run.next = null;
    return true;
  }

  /** Takes what goes out next, so nothing else goes first: what the user sent now, else all that waits. */
  private pick(run: ChatRun): void {
    run.next ??= this.deps.queue.claim(run.chatId);
  }

  /** Sends what was picked. */
  launch(chatId: string): void {
    const run = this.runs.get(chatId);
    if (!run?.next) return;
    const batch = run.next;
    run.next = null;
    batch.keep();
    this.go(run, batch, 'list').catch(() => {});
  }

  /** Nothing is on its way any more: the end of its reply is told now, if it came meanwhile, and what waits goes. */
  advance(chatId: string): void {
    const run = this.runOf(chatId);
    this.tellLate(run);
    const chat = this.deps.chatOf(chatId);
    if (run.over !== null || run.going || chat?.running) return;
    // No reply is left to stop: the message a Stop called back never started one.
    run.stopping = false;
    if (!chat) return;
    this.pick(run);
    this.launch(chatId);
  }

  /** What waits, given to the provider for the reply that runs; it tells what became of it through `emit`. */
  beginHandover(chatId: string, emit: (event: ChatEvent) => void): Handover | null {
    const run = this.runOf(chatId);
    if (run.handover || run.going || run.stopping || !this.deps.chatOf(chatId)?.running) return null;
    const batch = this.deps.queue.claim(chatId);
    if (!batch) return null;
    // Unmarked, a crash would bring it back as one the agent never had. It goes as the reply ends.
    if (!batch.handed()) {
      batch.back();
      return null;
    }
    run.handover = batch;
    const settle = (how: () => void, read?: ChatEvent) => {
      if (run.handover !== batch) return;
      run.handover = null;
      // Read during the reply, so it is told ahead of an end that waited for this.
      const late = this.takeLate(run);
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
    const run = this.runOf(chatId);
    for (const { handover, messageIds, text } of this.deps.queue.doubts(chatId)) {
      let read: boolean;
      try {
        read = await chat.holdsMessage(handover);
      } catch (err) {
        console.warn('[chats] could not ask the provider for a message; it is asked at the next opening', { name: err instanceof Error ? err.name : 'Error' });
        continue;
      }
      if (run.over !== null) return;
      if (read) this.deps.emit(chatId, { type: 'user_message', text, midReply: true, waitingIds: messageIds });
      this.deps.queue.settleDoubt(chatId, handover, read);
    }
  }

  /** Nobody waits for the provider's word on what it was handed any more. */
  private giveUpHandover(run: ChatRun): void {
    run.handover?.unsure();
    run.handover = null;
    this.tellLate(run);
  }

  private tellLate(run: ChatRun): void {
    for (const event of this.takeLate(run)) this.deps.emit(run.chatId, event);
  }

  private takeLate(run: ChatRun): ChatEvent[] {
    const late = run.late ?? [];
    run.late = null;
    return late;
  }

  /** Whether the event waits: a reply's end does until what is on its way settled, and all after it does too. */
  holdsBack(chatId: string, event: ChatEvent): boolean {
    const run = this.runs.get(chatId);
    if (run?.late) {
      run.late.push(event);
      return true;
    }
    if (!run || event.type !== 'turn_ended' || !(run.going || run.handover)) return false;
    run.late = [event];
    return true;
  }

  /** The event as the chat shows it. A message that starts a reply is the one on its way: it names the waiting messages it was, and its reply is a new one, not the one stopped before. */
  shown(chatId: string, event: ChatEvent): ChatEvent {
    const run = this.runs.get(chatId);
    if (!run || event.type !== 'user_message' || event.midReply) return event;
    // One the provider took although it was stopped starts a reply that is stopped too.
    run.stopping = run.going?.cancelled === true;
    run.unfinished = null;
    if (!run.going) return event;
    run.going.shown = true;
    const waitingIds = run.going.batch?.messageIds ?? [];
    return waitingIds.length === 0 ? event : { ...event, waitingIds };
  }

  /** What to save in place of a message of the user, when its words were scrubbed as they were typed: a vault that locked since could no longer hide them. Asked as it is shown, before it leaves the list. */
  savedAs(chatId: string, event: ChatEvent): ChatEvent | null {
    if (event.type !== 'user_message') return null;
    const words = event.midReply ? this.deps.queue.wordsOf(chatId, event.waitingIds ?? []) : (this.runs.get(chatId)?.going?.batch ?? null);
    if (words === null || words.text === words.kept) return null;
    return { ...event, text: event.text.includes(words.text) ? event.text.split(words.text).join(words.kept) : words.kept };
  }

  /** Whether the reply that ends is one the user stopped; asked once per reply. */
  wasStopped(chatId: string): boolean {
    const run = this.runs.get(chatId);
    if (!run?.stopping) return false;
    run.stopping = false;
    return true;
  }

  /** The reply is over: after a good end what waits is taken to go next, after an error it is held. */
  replyEnded(chatId: string, outcome: 'done' | 'error'): void {
    const run = this.runOf(chatId);
    if (outcome === 'error' && !run.next) this.deps.queue.hold(chatId);
    else this.pick(run);
  }

  /** Holds what waits, what was picked to go next included. */
  hold(chatId: string): void {
    this.deps.queue.hold(chatId);
    const run = this.runs.get(chatId);
    run?.next?.back();
    if (run) run.next = null;
  }

  /** The user stops the chat: its reply, a message on its way, and a paused chat that was to go on. */
  stop(chatId: string): Promise<void> {
    this.runOf(chatId).goesOn = false;
    return this.endReply(chatId);
  }

  /** Stops the reply that runs, calling a message on its way back first. No tool call of it starts to act from here on. */
  private endReply(chatId: string): Promise<void> {
    const run = this.runOf(chatId);
    // Through once the chat closed: its provider's answer is nothing to the chat opened next.
    const stopped = () => unlessStopped(this.stopReply(run), run.closed.signal).catch((err) => {
      if (run.over === null) throw err;
    });
    return replyStops.during(chatId, () => this.runs.get(chatId)?.stopping === true, stopped);
  }

  private async stopReply(run: ChatRun): Promise<void> {
    const { chatId } = run;
    // From the press on: a reply whose end is held back is told as stopped too, since the user saw it work.
    const markStopped = () => {
      if (run.late || this.deps.chatOf(chatId)?.running) run.stopping = true;
    };
    markStopped();
    const { going } = run;
    if (going) {
      going.cancelled = true;
      going.stop.abort();
      // One the provider took all the same has a reply to stop.
      if (!(await going.started) || run.going || run.over !== null) return;
      markStopped();
    }
    const chat = this.deps.chatOf(chatId);
    if (!chat) return;
    try {
      await chat.interrupt();
    } catch (err) {
      run.stopping = false;
      throw err;
    }
    // Its reply is over and only a handover holds the chat: Stop frees it.
    if (run.over === null && run.late) this.giveUpHandover(run);
  }

  /** The chat closes, for this reason: its run is over, what waits is held, and what is on its way is settled as far as anyone can tell. */
  shut(chatId: string, why: string = CLOSED): void {
    this.hold(chatId);
    const run = this.runs.get(chatId);
    if (!run) return;
    const { going } = run;
    if (going) {
      if (going.shown) going.batch?.sent();
      else if (going.handed) going.batch?.unsure();
      else going.batch?.back();
    }
    run.going = null;
    this.giveUpHandover(run);
    run.over = why;
    run.stopping = false;
    this.runs.delete(chatId);
    run.closed.abort();
    going?.stop.abort(new Error(why));
  }

  /** The provider chat is gone, so no reply of it is left to stop. */
  forget(chatId: string): void {
    const run = this.runs.get(chatId);
    if (run) run.stopping = false;
  }
}
