// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import { applyChatEvent, applyChatEvents, memoryOfferOf, newTranscript, type ChatEvent, type ChatEventEnvelope, type ChatProvider, type ChatTranscript } from './chat-events.js';
import type { ChatContext } from './chat-context.js';
import { keepsEffort, type ChatEffort } from './chat-effort.js';
import { rewindPlan, type RewindPlan } from './rewind-plan.js';
import { shownMessageIndex } from './chat-rewind.js';
import { applyLineEvent, chatLines, NO_LINES, type ChatLines } from './chat-lines.js';
import { usableConversation } from './chat-record.js';
import type { ApprovalMode } from '../ai/approval-mode.js';
import { savedRules, type ChatApprovals } from './chat-approvals.js';
import { pausedChat, type PausedChat, type PausedQuestion } from './chat-pause.js';
import { chatName } from './chat-name.js';
import { ChatOutbox, CLOSED, STOPPED_FIRST, type Submitted } from './chat-outbox.js';
import { ChatQueue, type Batch } from './chat-queue.js';
import type { WaitingStore } from './chat-queue-file.js';
import type { ProviderChat, ProviderChatFactory, ProviderChatPorts, ProviderChatResume, ProviderChatResumer } from './provider-chat.js';
import { chatTitleNow } from './chat-title-now.js';
import { CONTINUED, RESTART_LABEL, restartNote } from './restart-note.js';
import type { AskedAgain } from './restart-question.js';
import type { ChatRef } from '../request-caller.js';
import { ALL_OPEN_VAULTS, savedReach, type VaultReach } from './vault-reach.js';
import type { ChatReaches } from './chat-reach.js';
import { VAULT_PAUSE_LABEL, vaultPauseNote } from './vault-pause-note.js';
import type { BlockMemories } from '../memory/memory-block.js';
import { savedMemoryOff } from '../memory/memory-off.js';
import { withoutPictures } from './chat-screenshots.js';
import { ToldAhead, type KeptAhead } from './told-ahead.js';

export type { Handover, ProviderChat, ProviderChatFactory, ProviderChatOptions, ProviderChatPorts, ProviderChatResume, ProviderChatResumer } from './provider-chat.js';
export type { Submitted } from './chat-outbox.js';

export interface ChatHostOptions {
  now(): number;
  /** Closes the sessions a rewind was asked to close, those still open that the user has not taken over. */
  closeSessions(sessionIds: readonly string[]): Promise<void>;
  /**
   * Asks again, in the approval queue, a question that was waiting when Conduit closed; null when the
   * chat closed before the answer. Absent: such a question cannot be asked again here.
   */
  askAgain?(chat: ChatRef, provider: ChatProvider, question: PausedQuestion, emit: (event: ChatEvent) => void, stopped: AbortSignal): Promise<AskedAgain | null>;
  /** Each open chat's vault reach, read by the main process for every request the chat sends. */
  reaches?: Pick<ChatReaches, 'begin' | 'set' | 'end'>;
  /** Whether a vault is open now (by its open-vault id), told to a chat a vault lock paused as it continues. */
  isVaultOpen?(vaultId: string): boolean;
  /** Told when a chat starts or stops working with no event of its own to say so: a message starts on its way, or did not go. */
  workChanged?(): void;
  /** Where what waits in each chat is kept; absent: only while the app runs. */
  waiting?: WaitingStore;
  /** Told when a chat closes here, so what it did while open is forgotten. */
  ended?(chatId: string): void;
  /** The memories a chat gets with its first message; absent: chats get none. */
  memories?(chatId: string): BlockMemories;
  /** Whether this computer's "Use memory" switch is on; absent: on. Read when the first message goes out. */
  memoryOn?(): boolean;
  /**
   * A quiet chat's saved record, read to open it again for its next message or change; rejects with a
   * message for the user when it cannot be read. Absent: a quiet chat keeps everything here.
   */
  reopen?(chatId: string): Promise<{ point: ProviderChatResume; saved: readonly ChatEvent[] }>;
}

/** Why a vault lock pauses a chat, as its 'paused' event records it. */
export type VaultLockPause = Omit<Extract<ChatEvent, { type: 'paused' }>, 'type' | 'reason'>;

/**
 * How long a chat waits with no reply running before its provider process stops; with `reopen`, the
 * chat then holds nothing here until its next message or change opens it again from its saved record.
 */
export const CHAT_IDLE_STOP_MS = 10 * 60_000;

const CARRYING_ON = 'Answer the question in this chat first. The chat carries on once you do.';
const CANNOT_ASK_AGAIN = 'Conduit could not ask the user about it again.';

const NO_REWIND_OPTIONS: ChatHostOptions = {
  now: () => Date.now(),
  closeSessions: async () => {},
};

export interface ChatStartOptions {
  /** The model to start on; absent or null leaves the choice to the provider. */
  model?: string | null;
  /** The effort to start at; absent or null leaves the choice to the provider. */
  effort?: ChatEffort | null;
  /** Told to the chat ahead of the user's first message. */
  context?: ChatContext;
  /** The approval mode the chat starts in; absent: Ask, the mode that asks most. */
  approvalMode?: ApprovalMode;
  /** The vaults the chat can reach; absent: every open vault, including vaults opened later. */
  reach?: VaultReach;
  /** "Don't use memory": the chat loads and saves no memories. Fixed for the chat and saved with it. */
  memoryOff?: boolean;
  /** The chat is a run of this scheduled chat, for this run time; recorded with its first event. `late`: it started well after that time. */
  run?: { scheduleId: string; due: number; late?: boolean };
}

/**
 * What a quiet chat keeps here: its provider, what reads it while it is quiet, and what its saved
 * record cannot give back when it opens again. Its vault reach stays with the main process's reaches.
 */
interface QuietChat {
  provider: ChatProvider;
  /** What the agent is told ahead of a first message; the record keeps only its label. */
  ahead: KeptAhead;
  memoryOff: boolean;
  memoryOffer: ReturnType<typeof memoryOfferOf>;
}

/** A saved chat to open: `read` reads its record for one account, and `still` says whether that account is the one here now. */
export interface SavedChatSource {
  read(): Promise<{ provider: ChatProvider; point: ProviderChatResume; saved: readonly ChatEvent[] }>;
  still?(): boolean;
}

/** A saved chat on its way to open, known here before the first wait of it. */
interface Reopening {
  /** Why it does not open after all; null while nothing closed it. */
  closed: string | null;
  /** The user stopped it: it opens, and starts nothing. */
  stopped: boolean;
  still(): boolean;
}

/** Asked after every wait of an opening. */
function mustStillOpen({ closed, still }: Reopening): void {
  if (closed !== null || !still()) throw new Error(closed ?? CLOSED);
}

/** What Send now sends: a waiting message, or words just typed. */
export type SendNow = { readonly id: string } | { readonly text: string };

/** A quiet chat opening again; `stopped` is why a vault lock stopped it, which its message or change is told. */
interface Opening {
  done: Promise<void>;
  stopped: string | null;
}

const lockedWords = (why: VaultLockPause): string => `Paused because ${why.vault.name} is locked. Unlock it, then continue the chat.`;

const STOPPED_NOTE = 'Stopped';
const CONTINUING = 'This chat is already continuing.';
const REPLY_RUNNING = 'A reply is still running in this chat.';
const NO_MODEL_CHANGE = 'This chat cannot change its model.';

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

export class ChatHost {
  private readonly chats = new Map<string, ProviderChat>();
  private readonly providers = new Map<string, ChatProvider>();
  /** What each open chat shows, folded from what it published, so a rewind is checked against it. */
  private readonly transcripts = new Map<string, ChatTranscript>();
  private readonly emitters = new Map<string, (event: ChatEvent) => void>();
  /** Archiving publishes its own end. Suspending leaves the chat open. Neither needs a late provider exit. */
  private readonly detached = new WeakSet<(event: ChatEvent) => void>();
  /** Saved chats being opened again; closing one meanwhile marks it, so it closes once open. */
  private readonly resuming = new Map<string, Reopening>();
  /** What a provider says while a chat goes back or switches, published after the marker. */
  private readonly held = new Map<string, ChatEvent[]>();
  /** Chats carrying on after a restart: asking a question again, then telling the agent. */
  private readonly carrying = new Map<string, AbortController>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();
  /** How each chat records a change of its vault reach: with its first event while a new chat is quiet. */
  private readonly reachRecorders = new Map<string, (event: ChatEvent) => void>();
  /** A started chat's own emit, which first publishes what it held back until the chat said something. */
  private readonly providerEmits = new Map<string, (event: ChatEvent) => void>();
  /** Settles the wait of `firstEvent` for a chat that has not published anything yet. */
  private readonly firstEvents = new Map<string, { promise: Promise<void>; settle: () => void }>();
  /** The chats started with memory off; the choice is the chat's for as long as it is open. */
  private readonly memoryOffChats = new Set<string>();
  /** Each open chat's lines as its events show them, so it goes quiet only when its record can open it again. */
  private readonly lines = new Map<string, ChatLines>();
  /** Open chats gone quiet: only this and their reach are held until they are opened again. */
  private readonly quiet = new Map<string, QuietChat>();
  /** Quiet chats being opened again from their saved record; a lock meanwhile stops the opening, saying why. */
  private readonly waking = new Map<string, Opening>();
  /** What the user sent while a reply ran; kept outside the chat's own maps, which closing or going quiet clears. */
  readonly queue: ChatQueue;
  private readonly ahead = new ToldAhead({
    memoryOff: (chatId) => this.isMemoryOff(chatId),
    memories: (chatId) => this.options.memories?.(chatId) ?? null,
    record: (chatId, event) => (this.reachRecorders.get(chatId) ?? this.emitters.get(chatId))?.(event),
  });
  private readonly outbox: ChatOutbox;

  constructor(
    private readonly factories: Partial<Record<ChatProvider, ProviderChatFactory>>,
    private readonly publish: (envelope: ChatEventEnvelope) => void,
    private readonly newId: () => string = randomUUID,
    /** Told of each new chat before its provider chat exists, so nothing it publishes comes first. */
    private readonly onStart: (chatId: string, provider: ChatProvider) => void = () => {},
    private readonly resumers: Partial<Record<ChatProvider, ProviderChatResumer>> = {},
    private readonly options: ChatHostOptions = NO_REWIND_OPTIONS,
    /**
     * Each chat's approval mode and "This asset in this chat" answers, read by its tool approval and by
     * the main process's check. They belong to the chat, not to a part of it: a rewind keeps them.
     */
    private readonly rules?: Pick<ChatApprovals, 'begin' | 'setMode' | 'end'>,
  ) {
    this.queue = new ChatQueue(options.waiting);
    this.outbox = new ChatOutbox({
      queue: this.queue,
      chatOf: (chatId) => this.chats.get(chatId),
      awake: (chatId) => this.awake(chatId),
      // A quiet chat has no transcript here, and is quiet because it had a reply.
      begun: (chatId) => this.transcripts.get(chatId)?.messages.some((m) => m.role === 'user') ?? true,
      deliver: (chatId, chat, text, stopped) => this.ahead.deliver(chatId, chat, text, stopped),
      emit: (chatId, event) => this.emitters.get(chatId)?.(event),
      workChanged: () => this.options.workChanged?.(),
    });
  }

  /**
   * Opens a saved chat again under its own id, on the provider's saved conversation; a chat still
   * here whose provider stopped is replaced. The caller names the chat to the saved chats first.
   * The chat carries on in the approval mode and with the "This asset" answers it recorded; a chat
   * saved before chats had modes carries on in Ask. It reaches the vaults it last recorded; a chat that
   * never limited its reach reaches every open vault.
   *
   * A chat that was working when Conduit closed was paused: it asks again the questions that were
   * waiting, then tells the agent Conduit restarted, with `ownWords` when the user typed any.
   */
  async resume(chatId: string, provider: ChatProvider, point: ProviderChatResume, saved: readonly ChatEvent[] = [], ownWords: string | null = null): Promise<void> {
    await this.openSaved(chatId, { read: async () => ({ provider, point, saved }) }, ownWords === null ? null : { alone: ownWords });
  }

  /**
   * As `resume`, reading the chat as a step of its opening: the opening is known here from this call
   * on, so whatever closes or stops the chat while it is read, or at any wait after, wins. `alone` goes
   * by itself, as an older phone's message does; `message` takes the held ones along, as a message to an
   * open chat does; a Send now goes by itself.
   */
  async openSaved(chatId: string, source: SavedChatSource, words: { alone: string } | { message: string } | { now: SendNow } | null): Promise<Submitted> {
    if (this.resuming.has(chatId)) throw new Error(CONTINUING);
    if (this.isRunning(chatId)) throw new Error(REPLY_RUNNING);
    const opening: Reopening = { closed: null, stopped: false, still: source.still ?? (() => true) };
    this.resuming.set(chatId, opening);
    let batch: Batch | null = null;
    try {
      const { provider, point, saved } = await source.read();
      mustStillOpen(opening);
      if (!this.queue.isLoaded(chatId)) await this.queue.load(chatId);
      mustStillOpen(opening);
      if (words !== null && !('alone' in words)) batch = this.claimToOpen(chatId, words, opening.stopped);
      if (batch) this.outbox.setNext(chatId, batch);
      const alone = words !== null && 'alone' in words ? words.alone : null;
      return { outcome: (await this.reopenChat(chatId, provider, point, saved, alone ?? batch, null, opening)) ? 'sent' : 'waiting' };
    } catch (err) {
      if (this.resuming.get(chatId) === opening) this.resuming.delete(chatId);
      this.queue.hold(chatId);
      if (batch && this.outbox.takeNext(chatId, batch)) batch.refused();
      throw err;
    }
  }

  /** What goes first in a chat that opens; stopped already, it waits there, held, and nothing goes. */
  private claimToOpen(chatId: string, words: { message: string } | { now: SendNow }, stopped: boolean): Batch | null {
    if (!stopped) return 'message' in words ? this.queue.claimWith(chatId, words.message) : this.claimNow(chatId, words.now, true);
    const text = 'message' in words ? words.message : 'text' in words.now ? words.now.text : null;
    if (text !== null) this.queue.add(chatId, text);
    this.queue.hold(chatId);
    return null;
  }

  /**
   * Opens a saved chat again; a quiet chat that cannot open stays quiet, so its next message or change
   * tries again. `words` go once it is open; true when they went.
   */
  private async reopenChat(chatId: string, provider: ChatProvider, point: ProviderChatResume, saved: readonly ChatEvent[], words: Batch | string | null, quiet: QuietChat | null, opening: Reopening = { closed: null, stopped: false, still: () => true }): Promise<boolean> {
    const resumer = this.resumers[provider];
    if (!resumer) throw new Error(`${PROVIDER_NAMES[provider]} chats cannot continue after a restart yet. Start a new chat to carry on.`);
    // What is left here of the chat closes, not the chat that opens.
    this.resuming.delete(chatId);
    this.closeHere(chatId);
    const batch = typeof words === 'string' ? null : words;
    this.resuming.set(chatId, opening);
    let paused: PausedChat | null = null;
    let found = false;
    let stopped = false;
    try {
      const emit = this.emitter(chatId, applyChatEvents(newTranscript(provider), saved.map(withoutPictures)), chatLines(saved));
      const rules = savedRules(saved);
      this.rules?.begin(chatId, rules.mode ?? 'ask', emit, rules.passes);
      this.options.reaches?.begin(chatId, savedReach(saved));
      this.reachRecorders.set(chatId, emit);
      if (savedMemoryOff(saved)) this.memoryOffChats.add(chatId);
      const firstMessage = saved.find((e): e is Extract<ChatEvent, { type: 'user_message' }> => e.type === 'user_message')?.text ?? null;
      const chat = await resumer(chatId, emit, { ...point, lines: chatLines(saved), firstMessage }, this.portsFor(chatId, emit));
      try {
        mustStillOpen(opening);
      } catch (err) {
        chat.close();
        throw err;
      }
      this.providers.set(chatId, provider);
      this.chats.set(chatId, chat);
      if (!quiet) this.publish({ chatId, event: { type: 'continued' } });
      if (quiet) this.ahead.restore(chatId, quiet.ahead);
      if (this.queue.doubts(chatId).length > 0) await this.outbox.lookUp(chatId, chat);
      mustStillOpen(opening);
      // What was to go was found read instead; one the user stopped meanwhile is no longer next.
      found = batch !== null && batch.gone && this.outbox.takeNext(chatId, batch);
      paused = pausedChat(saved);
      stopped = opening.stopped;
      if (stopped) {
        if (paused) emit({ type: 'notice', text: STOPPED_NOTE });
        this.idleFrom(chatId);
      } else if (paused) void this.carryOn(chatId, provider, { id: chatId, name: chatTitleNow(chatId, chatName(provider, firstMessage)) }, paused, found ? null : words);
      else this.idleFrom(chatId);
    } catch (err) {
      this.forget(chatId);
      if (quiet && opening.closed === null) {
        this.options.reaches?.begin(chatId, savedReach(saved));
        this.quiet.set(chatId, quiet);
      }
      throw err;
    } finally {
      this.resuming.delete(chatId);
    }
    if (stopped) {
      this.outbox.advance(chatId);
      if (typeof words === 'string') throw new Error(STOPPED_FIRST);
      return found;
    }
    if (paused !== null) return found;
    if (typeof words === 'string') {
      await this.send(chatId, words);
      return true;
    }
    if (batch !== null && this.outbox.takeNext(chatId, batch)) return this.outbox.go(chatId, batch.text, batch);
    this.outbox.advance(chatId);
    return found;
  }

  /** Asks again what was waiting, then tells the agent Conduit restarted; a failure is noted in the chat and holds what waits. */
  private async carryOn(chatId: string, provider: ChatProvider, chat: ChatRef, paused: PausedChat, words: Batch | string | null): Promise<void> {
    const stop = new AbortController();
    this.carrying.set(chatId, stop);
    const emit = this.emitters.get(chatId)!;
    const batch = typeof words === 'string' ? null : words;
    // Continue has answered by the time these go.
    batch?.keep();
    try {
      const asked: AskedAgain[] = [];
      for (const question of paused.questions) {
        const again = this.options.askAgain
          ? await this.options.askAgain(chat, provider, question, emit, stop.signal)
          : { question, result: 'cannot' as const, message: CANNOT_ASK_AGAIN };
        if (stop.signal.aborted) return;
        if (again === null) {
          this.outbox.hold(chatId);
          return;
        }
        asked.push(again);
      }
      this.carrying.delete(chatId);
      if (batch && !this.outbox.takeNext(chatId, batch)) {
        emit({ type: 'notice', text: STOPPED_NOTE });
        this.outbox.advance(chatId);
        return;
      }
      const ownWords = typeof words === 'string' ? words : (batch?.text ?? null);
      const lock = paused.lock;
      const asSent = lock
        ? vaultPauseNote(lock, paused.sessions, this.options.isVaultOpen?.(lock.vault.id) ?? false, ownWords)
        : restartNote(asked, ownWords);
      const text = ownWords ?? CONTINUED;
      this.ahead.showAs(chatId, { asSent, text, context: lock ? VAULT_PAUSE_LABEL : RESTART_LABEL });
      await this.outbox.go(chatId, asSent, batch, (provided, stopped) => provided.send(asSent, text, stopped));
    } catch (err) {
      if (stop.signal.aborted) return;
      this.outbox.hold(chatId);
      emit({ type: 'notice', text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (this.carrying.get(chatId) === stop) this.carrying.delete(chatId);
      this.ahead.showAs(chatId, null);
    }
  }

  /** The provider process of a chat with no reply running stops after a while; the next message starts it again. */
  private idleFrom(chatId: string): void {
    this.stillBusy(chatId);
    const chat = this.chats.get(chatId);
    if (!chat?.suspend) return;
    const timer = setTimeout(() => {
      this.idle.delete(chatId);
      if (this.chats.get(chatId) !== chat || this.isWorking(chatId)) return;
      chat.suspend!();
      // A chat whose line names no conversation could not be opened again from its record: it stays.
      const lines = this.lines.get(chatId);
      if (this.options.reopen && lines && usableConversation(lines.current)) this.quieten(chatId);
    }, CHAT_IDLE_STOP_MS);
    timer.unref?.();
    this.idle.set(chatId, timer);
  }

  /** Lets go of everything a chat with no process holds, keeping that it is open, what it can reach, and what its record lacks. */
  private quieten(chatId: string): void {
    const kept: QuietChat = {
      provider: this.providers.get(chatId)!,
      ahead: this.ahead.kept(chatId),
      memoryOff: this.memoryOffChats.has(chatId),
      memoryOffer: this.memoryOffer(chatId),
    };
    this.forget(chatId, { keepReach: true });
    this.quiet.set(chatId, kept);
  }

  /** Opens a quiet chat again from its saved record, once however many ask at the same time. */
  private wake(chatId: string): Promise<void> {
    const known = this.waking.get(chatId);
    if (known) return known.done;
    const quiet = this.quiet.get(chatId);
    if (quiet === undefined || !this.options.reopen) return Promise.resolve();
    const reopen = this.options.reopen;
    const opening: Opening = { done: Promise.resolve(), stopped: null };
    opening.done = (async () => {
      try {
        const { point, saved } = await reopen(chatId);
        if (this.quiet.get(chatId) !== quiet) throw new Error(CLOSED);
        if (this.resuming.has(chatId)) throw new Error(CONTINUING);
        await this.reopenChat(chatId, quiet.provider, point, saved, null, quiet);
      } catch (err) {
        throw opening.stopped === null ? err : new Error(opening.stopped);
      }
    })().finally(() => this.waking.delete(chatId));
    this.waking.set(chatId, opening);
    return opening.done;
  }

  /** The open chat's provider chat, opening a quiet chat again first. */
  private async awake(chatId: string): Promise<ProviderChat> {
    await this.wake(chatId);
    return this.open(chatId);
  }

  private stillBusy(chatId: string): void {
    clearTimeout(this.idle.get(chatId));
    this.idle.delete(chatId);
  }

  start(provider: ChatProvider, options: ChatStartOptions = {}): string {
    const factory = this.factories[provider];
    if (!factory) throw new Error(`${PROVIDER_NAMES[provider]} chats are not available in this version of Conduit.`);
    const reach = options.reach ?? ALL_OPEN_VAULTS;
    const chatId = this.newId();
    this.queue.begin(chatId);
    this.onStart(chatId, provider);
    this.ahead.start(chatId, options.context ?? null);
    this.providers.set(chatId, provider);
    const publish = this.emitter(chatId, newTranscript(provider), NO_LINES);
    // The starting mode is recorded with the chat's first event, so a chat that never says anything is never
    // saved, nor is one closed before it did (its first message could not start it).
    const waiting: ChatEvent[] = [];
    let quiet = true;
    let settle = () => {};
    this.firstEvents.set(chatId, { promise: new Promise<void>((resolve) => (settle = resolve)), settle: () => settle() });
    const emit = (event: ChatEvent) => {
      if (quiet && !this.providers.has(chatId)) return;
      if (quiet) {
        quiet = false;
        waiting.splice(0).forEach(publish);
        this.firstEvents.delete(chatId);
        settle();
      }
      publish(event);
    };
    const record = (event: ChatEvent) => (quiet ? waiting.push(event) : publish(event));
    this.rules?.begin(chatId, options.approvalMode ?? 'ask', record);
    this.options.reaches?.begin(chatId, reach);
    this.reachRecorders.set(chatId, record);
    if (reach.kind === 'chosen') record({ type: 'vault_reach', reach });
    if (options.memoryOff) {
      this.memoryOffChats.add(chatId);
      record({ type: 'memory_off' });
    }
    if (options.effort) record({ type: 'effort', current: options.effort });
    if (options.run) record({ type: 'scheduled_run', schedule_id: options.run.scheduleId, due: options.run.due, ...(options.run.late ? { late: true } : {}) });
    this.providerEmits.set(chatId, emit);
    this.chats.set(chatId, factory(chatId, emit, { model: options.model ?? null, effort: options.effort ?? null }, this.portsFor(chatId, emit)));
    return chatId;
  }

  /**
   * Settles once the chat has published its first event, which is when it is saved and can be opened
   * from its record; at once for a chat that already has, and when the chat is closed without one.
   */
  firstEvent(chatId: string): Promise<void> {
    return this.firstEvents.get(chatId)?.promise ?? Promise.resolve();
  }

  /**
   * The chat could not take its first message (its provider did not start): it ends with the reason,
   * which closes it, so it is saved and shown as a failed chat instead of vanishing. False when not open here.
   */
  fail(chatId: string, message: string): boolean {
    const emit = this.providerEmits.get(chatId) ?? this.emitters.get(chatId);
    if (!this.chats.has(chatId) || !emit) return false;
    emit({ type: 'ended', message });
    return true;
  }

  /** Waiting questions stay waiting; the new mode decides the calls after it. */
  async setApprovalMode(chatId: string, mode: ApprovalMode): Promise<void> {
    await this.awake(chatId);
    this.rules?.setMode(chatId, mode);
  }

  /** The chat's next requests reach only these vaults; a request already running keeps the vault it chose. */
  async setReach(chatId: string, reach: VaultReach): Promise<void> {
    await this.awake(chatId);
    this.options.reaches?.set(chatId, reach);
    this.reachRecorders.get(chatId)?.({ type: 'vault_reach', reach });
  }

  /** The chat's emit: what it shows is folded into its transcript, then published, unless held for a marker. */
  private emitter(chatId: string, transcript: ChatTranscript, lines: ChatLines): (event: ChatEvent) => void {
    this.transcripts.set(chatId, transcript);
    this.lines.set(chatId, lines);
    let ended = false;
    const emit = (event: ChatEvent) => {
      if (this.detached.has(emit)) return;
      // An ordinary shutdown still awaits Claude's final exit and the end of a waiting question, but a
      // replaced process cannot end the chat that has since opened under the same id.
      const closing = event.type === 'ended' || (event.type === 'question_taken_down' && !ended);
      if (this.emitters.get(chatId) !== emit && (!closing || this.emitters.has(chatId))) return;
      const held = this.held.get(chatId);
      if (held) {
        held.push(event);
        return;
      }
      if (event.type === 'ended' && this.emitters.get(chatId) === emit && this.chats.has(chatId)) this.outbox.shut(chatId);
      if (this.outbox.holdsBack(chatId, event)) return;
      if (event.type === 'turn_ended' && this.outbox.wasStopped(chatId)) {
        emit({ type: 'turn_ended', outcome: 'done' });
        emit({ type: 'notice', text: STOPPED_NOTE });
        return;
      }
      const shown = this.outbox.shown(chatId, this.ahead.shown(chatId, event));
      const saveAs = this.outbox.savedAs(chatId, shown);
      const current = this.transcripts.get(chatId);
      // The host reads its transcript for rewinds and names, also for a phone, never for pictures.
      if (current) this.transcripts.set(chatId, applyChatEvent(current, withoutPictures(saveAs ?? shown)));
      const kept = this.lines.get(chatId);
      if (kept) this.lines.set(chatId, applyLineEvent(kept, shown));
      if (event.type === 'user_message') this.stillBusy(chatId);
      if (event.type === 'turn_ended') {
        this.idleFrom(chatId);
        this.outbox.replyEnded(chatId, event.outcome);
      }
      this.publish({ chatId, event: shown, ...(saveAs ? { saveAs } : {}) });
      if (event.type === 'turn_ended') this.outbox.launch(chatId);
      ended ||= event.type === 'ended';
      // A provider that ended takes no more messages: the chat closes here, so Continue opens it again.
      if (event.type === 'ended' && this.emitters.get(chatId) === emit && this.chats.has(chatId)) this.close(chatId);
    };
    this.emitters.set(chatId, emit);
    return emit;
  }

  /** Runs a provider's move, then publishes `marker` (when it succeeded) ahead of what the provider said meanwhile. */
  private async moving(chatId: string, move: () => Promise<void>, marker: () => ChatEvent): Promise<void> {
    const emit = this.emitters.get(chatId)!;
    const said: ChatEvent[] = [];
    this.held.set(chatId, said);
    let moved = false;
    try {
      await move();
      moved = true;
    } finally {
      this.held.delete(chatId);
      if (moved) emit(marker());
      for (const event of said) emit(event);
      this.options.workChanged?.();
      this.outbox.advance(chatId);
    }
  }

  /** The chat takes messages here: running, waiting for one, or quiet and opened again by its next one. */
  isOpen(chatId: string): boolean {
    // One closed while it opens again is in `waking` until its provider answers, but takes no more messages.
    return this.chats.has(chatId) || this.quiet.has(chatId) || (this.waking.has(chatId) && this.resuming.get(chatId)?.closed === null);
  }

  /** A reply is in flight in this chat, or a message is on its way to start one; one still opening, or going back to an earlier point, takes none yet. */
  isRunning(chatId: string): boolean {
    return (this.chats.get(chatId)?.running ?? false) || this.outbox.isBusy(chatId) || (this.chats.has(chatId) && this.resuming.has(chatId)) || this.held.has(chatId);
  }

  /** A reply is in flight, or the chat is asking again what waited before a restart. */
  isWorking(chatId: string): boolean {
    return this.isRunning(chatId) || this.carrying.has(chatId);
  }

  /** A saved chat is being opened again by Continue, and takes messages once it is. */
  isContinuing(chatId: string): boolean {
    return this.resuming.get(chatId)?.closed === null && !this.waking.has(chatId);
  }

  /** Read as a reply's end is published: another message goes out right after it. */
  goesOn(chatId: string): boolean {
    return this.outbox.goesOn(chatId);
  }

  /** The chats working now, each by its current name. */
  workingChats(): ChatRef[] {
    return this.openChats()
      .filter((chatId) => this.isWorking(chatId) && this.providers.has(chatId))
      .map((chatId) => {
        const first = this.transcripts.get(chatId)?.messages.find((m) => m.role === 'user');
        return { id: chatId, name: chatTitleNow(chatId, chatName(this.providers.get(chatId)!, first?.role === 'user' ? first.text : null)) };
      });
  }

  /** The chats open here, quiet ones and those on their way to open included. */
  openChats(): string[] {
    return [...new Set([...this.chats.keys(), ...this.quiet.keys(), ...this.waking.keys(), ...this.resuming.keys()])].filter((chatId) => this.isOpen(chatId) || this.isContinuing(chatId));
  }

  /**
   * A vault the chat uses locked: the chat records why, then stops like a chat Conduit closed under,
   * its questions taken down. Continue opens it again. False when the chat is not open here.
   */
  pause(chatId: string, why: VaultLockPause): boolean {
    // A quiet chat, or one opening again: the lock wins, so it never opens on a vault that locked meanwhile.
    const opening = this.waking.get(chatId);
    const reopening = this.resuming.get(chatId);
    if (!this.chats.has(chatId) && (opening || reopening || this.quiet.has(chatId))) {
      if (opening) opening.stopped = lockedWords(why);
      if (reopening) reopening.closed ??= lockedWords(why);
      this.close(chatId);
      this.publish({ chatId, event: { type: 'paused', reason: 'vault_locked', ...why } });
      return true;
    }
    const emit = this.emitters.get(chatId);
    if (!this.chats.has(chatId) || !emit) return false;
    emit({ type: 'paused', reason: 'vault_locked', ...why });
    this.close(chatId);
    return true;
  }

  /**
   * Adds an event Conduit itself tells the chat, such as a memory note: shown and saved like the
   * chat's own events. A chat not open here is saved and shown all the same.
   */
  note(chatId: string, event: ChatEvent): void {
    const emit = this.emitters.get(chatId);
    if (emit) emit(event);
    else this.publish({ chatId, event });
  }

  /** Memory is off for the chat: it was started with memory off, or "Use memory" is off on this computer. Nothing loads and every memory tool is refused. */
  isMemoryOff(chatId: string): boolean {
    return this.memoryOffChats.has(chatId) || this.quiet.get(chatId)?.memoryOff === true || this.options.memoryOn?.() === false;
  }

  /** The chat's card offering a personal vault for memories as its events show it; null when it never had one. */
  memoryOffer(chatId: string): ReturnType<typeof memoryOfferOf> {
    const quiet = this.quiet.get(chatId);
    if (quiet) return quiet.memoryOffer;
    const transcript = this.transcripts.get(chatId);
    return transcript ? memoryOfferOf(transcript) : null;
  }

  /** The provider a chat started on; it never changes. */
  providerOf(chatId: string): ChatProvider {
    const quiet = this.quiet.get(chatId);
    if (quiet !== undefined) return quiet.provider;
    this.open(chatId);
    return this.providers.get(chatId)!;
  }

  async setModel(chatId: string, model: string): Promise<void> {
    const chat = await this.awake(chatId);
    if (!chat.setModel) throw new Error(NO_MODEL_CHANGE);
    await chat.setModel(model);
  }

  async setEffort(chatId: string, effort: ChatEffort | null): Promise<void> {
    const chat = await this.awake(chatId);
    if (!chat.setEffort) throw new Error(keepsEffort(this.providerOf(chatId)));
    await chat.setEffort(effort);
  }

  /** Sends one message by itself, as a phone and a scheduled chat do: refused while the chat works, and what waits stays as it is. */
  async send(chatId: string, text: string): Promise<void> {
    if (this.carrying.has(chatId)) throw new Error(CARRYING_ON);
    const chat = this.chats.get(chatId);
    // A provider with a reply running refuses in its own words.
    if (chat?.running) return this.ahead.deliver(chatId, chat, text);
    if (this.isRunning(chatId)) throw new Error(REPLY_RUNNING);
    if (!(await this.outbox.go(chatId, text))) throw new Error(STOPPED_FIRST);
  }

  /** Sends the user's message with any held ones ahead of it, or adds it to those waiting while the chat works. */
  async submit(chatId: string, text: string): Promise<Submitted> {
    const opening = this.isContinuing(chatId) ? this.resuming.get(chatId) : undefined;
    if (opening && !this.queue.isLoaded(chatId)) {
      await this.queue.load(chatId);
      mustStillOpen(opening);
    }
    if (this.isWorking(chatId) || this.isContinuing(chatId)) {
      this.queue.add(chatId, text);
      return { outcome: 'waiting' };
    }
    const batch = this.queue.claimWith(chatId, text);
    return { outcome: (await this.outbox.go(chatId, batch.text, batch)) ? 'sent' : 'waiting' };
  }

  /**
   * Stops the reply, if one runs, and sends a waiting message, or words just typed, by itself next.
   * Settles once it went or, with a reply to stop, once that was asked to; the others stay as they were.
   */
  async sendNow(chatId: string, what: SendNow): Promise<Submitted> {
    if (this.carrying.has(chatId)) throw new Error(CARRYING_ON);
    const free = !this.isRunning(chatId);
    const batch = this.claimNow(chatId, what, free);
    if (!free) return this.outbox.goNow(chatId, batch);
    return { outcome: (await this.outbox.go(chatId, batch.text, batch)) ? 'sent' : 'waiting' };
  }

  private claimNow(chatId: string, what: SendNow, free: boolean): Batch {
    return 'id' in what ? this.queue.claimOne(chatId, what.id) : this.queue.claimAlone(chatId, what.text, free);
  }

  /** What the provider chat that tells its events to `emit` may take during a reply; one replaced since asks for a chat no longer its own. */
  private portsFor(chatId: string, emit: (event: ChatEvent) => void): ProviderChatPorts {
    const own = () => (this.providerEmits.get(chatId) ?? this.emitters.get(chatId)) === emit;
    return {
      beginHandover: () => (own() ? this.outbox.beginHandover(chatId, emit) : null),
      takesMidReply: (able) => {
        if (own()) this.queue.setMidReply(chatId, able);
      },
    };
  }

  /** What rewinding to before the message would change; null when the message is not shown. */
  async rewindPlan(chatId: string, messageId: string): Promise<RewindPlan | null> {
    await this.awake(chatId);
    const transcript = this.transcripts.get(chatId);
    return transcript ? rewindPlan(transcript, messageId) : null;
  }

  /**
   * Takes the chat back to before the user's message: the agent forgets the rest, which stays in the
   * chat as a hidden part. Nothing the agent did is undone; with `closeSessions`, the sessions opened
   * after that point close.
   */
  async rewind(chatId: string, messageId: string, { closeSessions }: { closeSessions: boolean }): Promise<void> {
    await this.wake(chatId);
    const chat = this.rewindable(chatId);
    const transcript = this.transcripts.get(chatId);
    const plan = transcript && rewindPlan(transcript, messageId);
    if (!transcript || !plan) throw new Error('That message is not in the chat any more.');
    const first = !transcript.messages.slice(0, shownMessageIndex(transcript, messageId)).some((m) => m.role === 'user');
    const part = this.newId();
    await this.moving(chatId, () => chat.rewind!(messageId, part), () => ({ type: 'rewound', id: part, messageId, at: this.options.now() }));
    if (first) this.ahead.again(chatId);
    if (closeSessions && plan.sessions.length > 0) await this.options.closeSessions(plan.sessions);
  }

  /** Shows the hidden part again and the agent remembers it; what followed its marker becomes the hidden part. */
  async switchBack(chatId: string, part: string): Promise<void> {
    await this.wake(chatId);
    const chat = this.rewindable(chatId);
    const shown = this.transcripts.get(chatId)?.messages.some((m) => m.role === 'part' && m.id === part) ?? false;
    if (!shown) throw new Error('That hidden part is not in the chat any more.');
    await this.moving(chatId, () => chat.switchBack!(part), () => ({ type: 'switched_back', id: part, at: this.options.now() }));
  }

  private rewindable(chatId: string): ProviderChat {
    const chat = this.open(chatId);
    if (!chat.rewind || !chat.switchBack) throw new Error(`${PROVIDER_NAMES[this.providerOf(chatId)]} chats cannot be rewound in this version of Conduit.`);
    if (this.isRunning(chatId)) throw new Error('Wait for the reply to finish, then rewind.');
    if (this.carrying.has(chatId)) throw new Error(CARRYING_ON);
    return chat;
  }

  /**
   * Stops the chat, a message on its way included, and holds what waits: nothing goes out until the
   * user says so. A running reply ends as done with a short note, and the chat takes the next message.
   */
  async interrupt(chatId: string): Promise<void> {
    this.outbox.hold(chatId);
    const opening = this.resuming.get(chatId);
    if (opening) opening.stopped = true;
    // A chat that is closed is refused; one quiet, or only opening, has no reply to stop.
    if (!this.isRunning(chatId) && !this.isOpen(chatId) && !this.isContinuing(chatId)) this.open(chatId);
    await this.outbox.stop(chatId);
  }

  private open(chatId: string): ProviderChat {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('This chat is not open.');
    return chat;
  }

  close(chatId: string, reason?: 'archive'): void {
    this.outbox.shut(chatId);
    this.closeHere(chatId, reason);
  }

  /** Closes the chat here, leaving what waits in it and is on its way to it alone. */
  private closeHere(chatId: string, reason?: 'archive'): void {
    // Codex and quiet chats do not emit an end when closed. Notify all listeners, including
    // a window whose active or parked chat was archived from a phone.
    if (reason === 'archive' && this.isOpen(chatId)) this.publish({ chatId, event: { type: 'ended' } });
    // A quiet chat has no provider chat here; one opening again closes once open, as a chat resuming does.
    if (this.quiet.delete(chatId) && !this.chats.has(chatId) && !this.resuming.has(chatId)) {
      this.options.reaches?.end(chatId);
      return;
    }
    const chat = this.chats.get(chatId);
    const resuming = this.resuming.get(chatId);
    if (resuming) resuming.closed ??= CLOSED;
    this.carrying.get(chatId)?.abort();
    this.forget(chatId, { detach: reason === 'archive' });
    chat?.close();
  }

  private forget(chatId: string, { keepReach = false, detach = false }: { keepReach?: boolean; detach?: boolean } = {}): void {
    this.firstEvents.get(chatId)?.settle();
    this.firstEvents.delete(chatId);
    this.chats.delete(chatId);
    this.ahead.forget(chatId);
    this.providers.delete(chatId);
    this.transcripts.delete(chatId);
    this.lines.delete(chatId);
    const emit = this.emitters.get(chatId);
    if (emit && (keepReach || detach)) this.detached.add(emit);
    this.emitters.delete(chatId);
    this.held.delete(chatId);
    this.carrying.delete(chatId);
    this.stillBusy(chatId);
    this.rules?.end(chatId);
    this.reachRecorders.delete(chatId);
    this.providerEmits.delete(chatId);
    this.memoryOffChats.delete(chatId);
    this.outbox.forget(chatId);
    this.queue.setMidReply(chatId, false);
    // In the same turn as the chat's close, so no request of its token runs between with no reach.
    if (!keepReach) this.options.reaches?.end(chatId);
    this.options.ended?.(chatId);
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys(), ...this.resuming.keys(), ...this.quiet.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return this.openChats().filter((chatId) => this.isRunning(chatId)).length;
  }
}
