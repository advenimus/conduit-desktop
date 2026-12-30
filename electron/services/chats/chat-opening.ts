// Chats on their way to open again from their saved record: by Continue, or a quiet one by its next
// message or change. An opening is known here from its first step on, so whatever closes, locks or
// stops the chat at any wait of it wins.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import { STOPPED_NOTE, type ChatCarryOn } from './chat-carry-on.js';
import { CLOSED, type ChatOutbox } from './chat-outbox.js';
import { pausedChat } from './chat-pause.js';
import type { Batch, ChatQueue, SendNow, Submitted } from './chat-queue.js';
import type { ProviderChat, ProviderChatResume } from './provider-chat.js';
import type { ChatRef } from '../request-caller.js';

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

/** `alone` goes by itself, as an older phone's message does; `message` takes the held ones along, as a message to an open chat does. */
export type OpeningWords = { readonly alone: string } | { readonly message: string } | { readonly now: SendNow };

interface Opening {
  /** Why it does not open after all; null while nothing closed it. */
  closed: string | null;
  /** The user stopped it: it opens, and starts nothing. */
  stopped: boolean;
  still(): boolean;
}

/** A quiet chat opening again; `locked` is why a vault lock stopped it, which its message or change is told. */
interface Waking {
  done: Promise<void>;
  locked: string | null;
}

/** Asked after every wait of an opening. */
function mustStillOpen({ closed, still }: Opening): void {
  if (closed !== null || !still()) throw new Error(closed ?? CLOSED);
}

export interface ChatOpeningDeps<Quiet extends { readonly provider: ChatProvider }> {
  readonly queue: ChatQueue;
  readonly outbox: ChatOutbox;
  readonly carrying: ChatCarryOn;
  /** Open chats with no process, which open again here. */
  readonly quiet: Map<string, Quiet>;
  /** A quiet chat's saved record. Absent: a quiet chat keeps everything and is never opened again. */
  readonly reopen?: (chatId: string) => Promise<Omit<SavedChatToOpen, 'provider'>>;
  isRunning(chatId: string): boolean;
  /** Closes what is left of the chat that opens again; throws, closing nothing, when its provider's chats cannot. */
  makeRoom(chatId: string, provider: ChatProvider): void;
  /** Puts the chat here on its provider's saved conversation; `mustStillOpen` throws once it may not open any more. */
  start(chatId: string, from: SavedChatToOpen, quiet: Quiet | null, mustStillOpen: () => void): Promise<{ chat: ProviderChat; ref: ChatRef; emit: (event: ChatEvent) => void }>;
  /** Takes away what `start` put here. */
  undo(chatId: string): void;
  /** The chat goes back to being quiet, as it could not open. */
  quietAgain(chatId: string, quiet: Quiet, saved: readonly ChatEvent[]): void;
  idle(chatId: string): void;
}

export class ChatOpenings<Quiet extends { readonly provider: ChatProvider }> {
  private readonly openings = new Map<string, Opening>();
  /** The quiet ones among them, from before their record is read. */
  private readonly waking = new Map<string, Waking>();

  constructor(private readonly deps: ChatOpeningDeps<Quiet>) {}

  has(chatId: string): boolean {
    return this.openings.has(chatId);
  }

  ids(): string[] {
    return [...this.openings.keys()];
  }

  /** A quiet chat opens again, and nothing closed it meanwhile. */
  isWaking(chatId: string): boolean {
    return this.waking.has(chatId) && this.openings.get(chatId)?.closed === null;
  }

  /** A saved chat is being opened again by Continue, and nothing closed it meanwhile. */
  isContinuing(chatId: string): boolean {
    return this.openings.get(chatId)?.closed === null && !this.waking.has(chatId);
  }

  /** Opens a saved chat, reading it as a step of its opening; `words` go first. */
  async open(chatId: string, source: SavedChatSource, words: OpeningWords | null): Promise<Submitted> {
    const { queue, outbox } = this.deps;
    if (this.openings.has(chatId)) throw new Error(CONTINUING);
    if (this.deps.isRunning(chatId)) throw new Error(REPLY_RUNNING);
    const opening: Opening = { closed: null, stopped: false, still: source.still ?? (() => true) };
    this.openings.set(chatId, opening);
    let batch: Batch | null = null;
    try {
      const from = await source.read();
      mustStillOpen(opening);
      await queue.load(chatId);
      mustStillOpen(opening);
      batch = words && this.claim(chatId, words);
      if (batch) outbox.setNext(chatId, batch);
      if (opening.stopped) outbox.hold(chatId);
      await this.reopen(chatId, from, batch, null, opening);
    } catch (err) {
      if (this.openings.get(chatId) === opening) this.openings.delete(chatId);
      if (batch) outbox.takeNext(chatId, batch);
      outbox.hold(chatId);
      if (batch === null) throw err;
      batch.fail(err);
    }
    return batch?.answer() ?? { outcome: 'waiting' };
  }

  private claim(chatId: string, words: OpeningWords): Batch {
    if ('message' in words) return this.deps.queue.claimWith(chatId, words.message);
    return this.deps.queue.claimNow(chatId, 'alone' in words ? { text: words.alone } : words.now, true);
  }

  /** Opens a quiet chat again, once however many ask at the same time; one that is not quiet stays as it is. */
  wake(chatId: string): Promise<void> {
    const known = this.waking.get(chatId);
    if (known) return known.done;
    const quiet = this.deps.quiet.get(chatId);
    const { reopen } = this.deps;
    if (quiet === undefined || !reopen) return Promise.resolve();
    const waking: Waking = { done: Promise.resolve(), locked: null };
    waking.done = (async () => {
      try {
        const { point, saved } = await reopen(chatId);
        if (this.deps.quiet.get(chatId) !== quiet) throw new Error(CLOSED);
        if (this.openings.has(chatId)) throw new Error(CONTINUING);
        await this.reopen(chatId, { provider: quiet.provider, point, saved }, null, quiet, { closed: null, stopped: false, still: () => true });
      } catch (err) {
        throw waking.locked === null ? err : new Error(waking.locked);
      }
    })().finally(() => this.waking.delete(chatId));
    this.waking.set(chatId, waking);
    return waking.done;
  }

  /** `words` go once the chat is open. A quiet chat that cannot open stays quiet, so its next message or change tries again. */
  private async reopen(chatId: string, from: SavedChatToOpen, words: Batch | null, quiet: Quiet | null, opening: Opening): Promise<void> {
    const { queue, outbox, carrying } = this.deps;
    // Out of the way first: what is left here of the chat closes, not the chat that opens.
    this.openings.delete(chatId);
    this.deps.makeRoom(chatId, from.provider);
    this.openings.set(chatId, opening);
    let carriesOn = false;
    try {
      const { chat, ref, emit } = await this.deps.start(chatId, from, quiet, () => mustStillOpen(opening));
      if (queue.doubts(chatId).length > 0) await outbox.lookUp(chatId, chat);
      mustStillOpen(opening);
      // What was to go was found read instead; one the user stopped meanwhile is no longer next.
      const found = words !== null && words.gone && outbox.takeNext(chatId, words);
      const paused = pausedChat(from.saved);
      carriesOn = paused !== null && !opening.stopped;
      if (paused && carriesOn) void carrying.run(ref, from.provider, paused, found ? null : words, emit);
      else {
        if (paused) emit({ type: 'notice', text: STOPPED_NOTE });
        this.deps.idle(chatId);
      }
    } catch (err) {
      this.deps.undo(chatId);
      if (quiet && opening.closed === null) this.deps.quietAgain(chatId, quiet, from.saved);
      throw err;
    } finally {
      this.openings.delete(chatId);
    }
    if (carriesOn) return;
    if (words !== null && outbox.takeNext(chatId, words)) await outbox.submit(chatId, words);
    else outbox.advance(chatId);
  }

  /** Reads in what waits in a chat Continue opens, before a message joins it. */
  async readIn(chatId: string): Promise<void> {
    const opening = this.openings.get(chatId);
    await this.deps.queue.load(chatId);
    if (opening) mustStillOpen(opening);
  }

  /** The user stopped the chat: it opens, and starts nothing. */
  stop(chatId: string): void {
    const opening = this.openings.get(chatId);
    if (opening) opening.stopped = true;
  }

  /** The chat closed: it does not open after all. */
  close(chatId: string): void {
    const opening = this.openings.get(chatId);
    if (opening) opening.closed ??= CLOSED;
  }

  /** A vault the chat uses locked, so it does not open; what asked for it is told `why`. False when it is not opening. */
  lock(chatId: string, why: string): boolean {
    const waking = this.waking.get(chatId);
    const opening = this.openings.get(chatId);
    if (waking) waking.locked = why;
    if (opening) opening.closed ??= why;
    return waking !== undefined || opening !== undefined;
  }
}
