// Chats on their way to open again from their saved record: by Continue, or a quiet one by its next
// message or change. An opening is known here from its first step on, so whatever closes, locks or
// stops the chat at any wait of it wins.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import { CLOSED, STOPPED_NOTE, type ChatOutbox, type ChatRun } from './chat-outbox.js';
import { pausedChat } from './chat-pause.js';
import type { Batch, ChatQueue, Submitted } from './chat-queue.js';
import type { ProviderChat, ProviderChatResume } from './provider-chat.js';
import type { TypedWords } from './typed-words.js';

const CONTINUING = 'This chat is already continuing.';
export const REPLY_RUNNING = 'A reply is still running in this chat.';

export interface SavedChatToOpen {
  readonly provider: ChatProvider;
  readonly point: ProviderChatResume;
  readonly saved: readonly ChatEvent[];
}

/** A saved chat to open: `read` reads its record for one account, and `still` says whether that account is the one here now. */
export interface SavedChatSource {
  read(): Promise<SavedChatToOpen>;
  still?(): boolean;
}

/**
 * What goes first once the chat is open. `alone` goes by itself, as an older phone's message and a
 * typed Send now do; `message` takes the held ones along, as a message to an open chat does; `waiting`
 * is a message on the chat's list, sent now.
 */
export type OpeningWords = { readonly alone: TypedWords } | { readonly message: TypedWords } | { readonly waiting: string };

interface Opening {
  readonly run: ChatRun;
  still(): boolean;
}

/** Asked after every wait of an opening. */
function mustStillOpen({ run, still }: Opening): void {
  if (run.over !== null || !still()) throw new Error(run.over ?? CLOSED);
}

export interface ChatOpeningDeps<Quiet extends { readonly provider: ChatProvider }> {
  readonly queue: ChatQueue;
  readonly outbox: ChatOutbox;
  /** Open chats with no process, which open again here. */
  readonly quiet: Map<string, Quiet>;
  /** A quiet chat's saved record. Absent: a quiet chat keeps everything and is never opened again. */
  readonly reopen?: (chatId: string) => Promise<Omit<SavedChatToOpen, 'provider'>>;
  isRunning(chatId: string): boolean;
  /** Closes what is left of the chat that opens again; throws, closing nothing, when its provider's chats cannot. */
  makeRoom(chatId: string, provider: ChatProvider): void;
  /** Puts the chat here on its provider's saved conversation; `mustStillOpen` throws once it may not open any more. */
  start(chatId: string, from: SavedChatToOpen, quiet: Quiet | null, mustStillOpen: () => void): Promise<{ chat: ProviderChat }>;
  /** Takes away what `start` put here. */
  undo(chatId: string): void;
  /** The chat goes back to being quiet, as it could not open. */
  quietAgain(chatId: string, quiet: Quiet, saved: readonly ChatEvent[]): void;
  /** The chat is open here, quiet or not. */
  isHere(chatId: string): boolean;
  idle(chatId: string): void;
}

export class ChatOpenings<Quiet extends { readonly provider: ChatProvider }> {
  private readonly openings = new Map<string, Opening>();
  /** The quiet ones among them, from before their record is read. */
  private readonly waking = new Map<string, { readonly run: ChatRun; readonly done: Promise<void> }>();

  constructor(private readonly deps: ChatOpeningDeps<Quiet>) {}

  has(chatId: string): boolean {
    return this.openings.has(chatId);
  }

  ids(): string[] {
    return [...this.openings.keys()];
  }

  /** A quiet chat opens again, and nothing closed it meanwhile. */
  isWaking(chatId: string): boolean {
    return this.wakes(chatId) && this.isUnderWay(chatId);
  }

  /** A saved chat is being opened again by Continue, and nothing closed it meanwhile. */
  isContinuing(chatId: string): boolean {
    return !this.wakes(chatId) && this.isUnderWay(chatId);
  }

  /** One a lock closed as its record was read may still be reading it, with the chat opened again since. */
  private wakes(chatId: string): boolean {
    return this.waking.get(chatId)?.run.over === null;
  }

  private isUnderWay(chatId: string): boolean {
    return this.openings.get(chatId)?.run.over === null;
  }

  /** Opens a saved chat, reading it as a step of its opening; `words` have their place on its list from this call on, and go first. */
  async open(chatId: string, source: SavedChatSource, words: OpeningWords | null): Promise<Submitted> {
    const { queue, outbox } = this.deps;
    if (this.openings.has(chatId)) throw new Error(CONTINUING);
    if (this.deps.isRunning(chatId)) throw new Error(REPLY_RUNNING);
    const run = outbox.runOf(chatId);
    run.goesOn = true;
    const opening: Opening = { run, still: source.still ?? (() => true) };
    this.openings.set(chatId, opening);
    let batch: Batch | null = null;
    const goesNext = (next: Batch) => {
      batch = next;
      outbox.setNext(chatId, next);
    };
    try {
      if (words && 'message' in words) goesNext(queue.arrive(chatId, words.message, 'message'));
      if (words && 'alone' in words) goesNext(queue.arrive(chatId, words.alone, 'alone'));
      const from = await source.read();
      mustStillOpen(opening);
      await queue.load(chatId);
      mustStillOpen(opening);
      if (words && 'waiting' in words) {
        goesNext(queue.claimOne(chatId, words.waiting));
        if (!run.goesOn) outbox.hold(chatId);
      }
      if (words && 'message' in words) outbox.takeFree(chatId, batch);
      await this.reopen(chatId, from, null, opening);
      // Free only from the step its first words go in, so nothing else goes before them.
      this.openings.delete(chatId);
      // And whatever came while it opened.
      if (words && 'message' in words) outbox.takeFree(chatId, batch);
      await this.goOn(run, batch);
    } catch (err) {
      if (this.openings.get(chatId) === opening) this.openings.delete(chatId);
      this.didNotOpen(run, batch, err);
      if (batch === null) throw err;
    }
    return (batch as Batch | null)?.answer() ?? { outcome: 'waiting' };
  }

  /** What was to go first goes back with its caller, and the rest is held. */
  private didNotOpen(run: ChatRun, batch: Batch | null, err: unknown): void {
    const { outbox } = this.deps;
    const { chatId } = run;
    if (run.over !== null) {
      batch?.fail(err, this.deps.isHere(chatId) || this.openings.has(chatId));
      return;
    }
    if (batch) outbox.takeNext(chatId, batch);
    outbox.hold(chatId);
    batch?.fail(err);
    if (!this.deps.isHere(chatId)) outbox.shut(chatId);
  }

  /** The chat is open: what the user let go goes, and a paused chat is told to carry on unless they stopped it. */
  private async goOn(run: ChatRun, words: Batch | null): Promise<void> {
    const { outbox } = this.deps;
    const { chatId, unfinished, goesOn } = run;
    run.goesOn = false;
    // What was to go was found read instead; one the user stopped meanwhile is no longer next.
    const found = words !== null && words.gone && outbox.takeNext(chatId, words);
    if (unfinished && !goesOn) outbox.tell(chatId, { type: 'notice', text: STOPPED_NOTE });
    if (words && !found && outbox.takeNext(chatId, words)) await outbox.submit(chatId, words);
    else if (unfinished && goesOn && run.next === null) outbox.carryOn(chatId);
    else outbox.advance(chatId);
  }

  /**
   * Opens a quiet chat again, once however many ask at the same time; one that is not quiet stays as it
   * is. Only that: a paused chat is told to carry on with the user's next message, never because
   * something needed the chat open.
   */
  wake(chatId: string): Promise<void> {
    const known = this.waking.get(chatId);
    if (known?.run.over === null) return known.done;
    const quiet = this.deps.quiet.get(chatId);
    const { reopen } = this.deps;
    if (quiet === undefined || !reopen) return Promise.resolve();
    const run = this.deps.outbox.runOf(chatId);
    const done = (async () => {
      try {
        const { point, saved } = await reopen(chatId);
        if (this.deps.quiet.get(chatId) !== quiet) throw new Error(CLOSED);
        if (this.openings.has(chatId)) throw new Error(CONTINUING);
        await this.reopen(chatId, { provider: quiet.provider, point, saved }, quiet, { run, still: () => true });
        this.openings.delete(chatId);
        this.deps.outbox.advance(chatId);
      } catch (err) {
        // A lock says more than what then failed.
        throw run.over === null || run.over === CLOSED ? err : new Error(run.over);
      }
    })().finally(() => {
      if (this.waking.get(chatId)?.run === run) this.waking.delete(chatId);
    });
    this.waking.set(chatId, { run, done });
    return done;
  }

  /** Puts the chat here again, still as one that opens. A quiet chat that cannot open stays quiet, so its next message or change tries again. */
  private async reopen(chatId: string, from: SavedChatToOpen, quiet: Quiet | null, opening: Opening): Promise<void> {
    const { queue, outbox } = this.deps;
    const { run } = opening;
    // Out of the way first: what is left here of the chat closes, not the chat that opens.
    this.openings.delete(chatId);
    this.deps.makeRoom(chatId, from.provider);
    this.openings.set(chatId, opening);
    try {
      const { chat } = await this.deps.start(chatId, from, quiet, () => mustStillOpen(opening));
      if (queue.doubts(chatId).length > 0) await outbox.lookUp(chatId, chat);
      mustStillOpen(opening);
      const paused = pausedChat(from.saved);
      run.unfinished = paused && { paused, asked: [] };
      this.deps.idle(chatId);
    } catch (err) {
      this.deps.undo(chatId);
      if (quiet && run.over === null) this.deps.quietAgain(chatId, quiet, from.saved);
      this.openings.delete(chatId);
      throw err;
    }
  }
}
