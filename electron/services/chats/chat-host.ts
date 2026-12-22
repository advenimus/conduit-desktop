// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import { applyChatEvent, applyChatEvents, memoryOfferOf, newTranscript, type ChatEvent, type ChatEventEnvelope, type ChatProvider, type ChatTranscript } from './chat-events.js';
import { contextLabel, withContext, type ChatContext } from './chat-context.js';
import { keepsEffort, type ChatEffort } from './chat-effort.js';
import { rewindPlan, type RewindPlan } from './rewind-plan.js';
import { shownMessageIndex } from './chat-rewind.js';
import { applyLineEvent, chatLines, NO_LINES, type ChatLines } from './chat-lines.js';
import { usableConversation } from './chat-record.js';
import type { ApprovalMode } from '../ai/approval-mode.js';
import { savedRules, type ChatApprovals } from './chat-approvals.js';
import { pausedChat, type PausedChat, type PausedQuestion } from './chat-pause.js';
import { chatName } from './chat-name.js';
import { chatTitleNow } from './chat-title-now.js';
import { CONTINUED, RESTART_LABEL, restartNote } from './restart-note.js';
import type { AskedAgain } from './restart-question.js';
import type { ChatRef } from '../request-caller.js';
import { ALL_OPEN_VAULTS, savedReach, type VaultReach } from './vault-reach.js';
import type { ChatReaches } from './chat-reach.js';
import { VAULT_PAUSE_LABEL, vaultPauseNote } from './vault-pause-note.js';
import { memoryBlock, type BlockMemories } from '../memory/memory-block.js';
import { MEMORY_OFF_LINE, savedMemoryOff } from '../memory/memory-off.js';
import { withoutPictures } from './chat-screenshots.js';

/** One chat on one provider. Implemented per provider; emits ChatEvents through the factory's emit. */
export interface ProviderChat {
  /**
   * Sends the user's message; rejects with a message for the user when the chat cannot take it. It
   * settles once the provider took the message, never waiting for the reply, which arrives as events
   * and can wait on the user for as long as it takes. `ownWords` is what the user typed, without any
   * context Conduit put ahead of it.
   */
  send(text: string, ownWords?: string): Promise<void>;
  /** Stops the running reply, if any. */
  interrupt(): Promise<void>;
  /** Ends the provider process and anything the chat holds. */
  close(): void;
  /**
   * Stops the provider process of a chat with no reply running, keeping the chat: the next message
   * starts it again on the same conversation. Absent when the provider keeps nothing per chat.
   */
  suspend?(): void;
  /** A reply is in flight. */
  readonly running: boolean;
  /** Changes the model from the next message on; a reply that runs finishes on the model it started on. */
  setModel?(model: string): Promise<void>;
  /** Changes the effort for the next replies; null goes back to the provider's default. Absent when the provider keeps a chat at the effort it started with. */
  setEffort?(effort: ChatEffort | null): Promise<void>;
  /**
   * Makes the agent remember only what came before the user's message `messageId`, keeping what it
   * remembered so far as the hidden part `part`, to switch back to. Absent when the provider cannot rewind.
   */
  rewind?(messageId: string, part: string): Promise<void>;
  /** Makes the agent remember the hidden part `part` again, keeping what it remembered so far in its place. */
  switchBack?(part: string): Promise<void>;
}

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

export interface ProviderChatOptions {
  /** The model to start on; null leaves the choice to the provider. */
  model: string | null;
  /** The effort to start at; absent or null leaves the choice to the provider. */
  effort?: ChatEffort | null;
}

export type ProviderChatFactory = (chatId: string, emit: (event: ChatEvent) => void, options: ProviderChatOptions) => ProviderChat;

/** Where a saved chat picks up: its provider's conversation id and model, from its last `conversation` event. */
export interface ProviderChatResume {
  conversationId: string;
  model: string | null;
  /** The effort it was last at; absent: the provider's default. */
  effort?: ChatEffort;
  /** The saved chat's lines: what the agent remembers now and what each hidden part keeps. */
  lines?: ChatLines;
  /** The chat's first message as the user wrote it, which names the chat in its questions. */
  firstMessage?: string | null;
}

/** Opens a saved chat's conversation again with the provider; rejects with a message for the user when it cannot. */
export type ProviderChatResumer = (chatId: string, emit: (event: ChatEvent) => void, resume: ProviderChatResume) => Promise<ProviderChat>;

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

/** What waits for the chat's first message (a context, its memories), and that message as the provider got it once sent. */
interface FirstMessage {
  context: ChatContext | null;
  /** The memory block, once loaded: loaded at the first send, kept should that send fail. */
  memories: { block: string | null } | null;
  sent: { asSent: string; text: string } | null;
}

/**
 * What a quiet chat keeps here: its provider, what reads it while it is quiet, and what its saved
 * record cannot give back when it opens again. Its vault reach stays with the main process's reaches.
 */
interface QuietChat {
  provider: ChatProvider;
  /** Told again after a rewind to before the first message; the record keeps only its label. */
  context: ChatContext | null;
  /** A first message still to send after a rewind, with what goes ahead of it. */
  first: FirstMessage | null;
  memoryOff: boolean;
  memoryOffer: ReturnType<typeof memoryOfferOf>;
}

/** A quiet chat opening again; `stopped` is why a vault lock stopped it, which its message or change is told. */
interface Opening {
  done: Promise<void>;
  stopped: string | null;
}

const lockedWords = (why: VaultLockPause): string => `Paused because ${why.vault.name} is locked. Unlock it, then continue the chat.`;

const UNREADABLE: BlockMemories = { vaults: [], count: 0, leftOut: 0, locked: 0, unreadable: 0, failed: true };

const STOPPED_NOTE = 'Stopped';
const NO_MODEL_CHANGE = 'This chat cannot change its model.';

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

export class ChatHost {
  private readonly chats = new Map<string, ProviderChat>();
  private readonly firstMessages = new Map<string, FirstMessage>();
  private readonly providers = new Map<string, ChatProvider>();
  /** What each open chat shows, folded from what it published, so a rewind is checked against it. */
  private readonly transcripts = new Map<string, ChatTranscript>();
  private readonly emitters = new Map<string, (event: ChatEvent) => void>();
  /** Archiving publishes its own end. Suspending leaves the chat open. Neither needs a late provider exit. */
  private readonly detached = new WeakSet<(event: ChatEvent) => void>();
  /** The context each chat was started with, told again after a rewind to before the first message. */
  private readonly contexts = new Map<string, ChatContext>();
  /** Saved chats being opened again; closing one meanwhile marks it, so it closes once open. */
  private readonly resuming = new Map<string, { closed: boolean }>();
  /** What a provider says while a chat goes back or switches, published after the marker. */
  private readonly held = new Map<string, ChatEvent[]>();
  /** Chats carrying on after a restart: asking a question again, then telling the agent. */
  private readonly carrying = new Map<string, AbortController>();
  /** A message Conduit sends for the user, shown as the user's own words with a label. */
  private readonly told = new Map<string, { asSent: string; text: string; context: string }>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();
  /** How each chat records a change of its vault reach: with its first event while a new chat is quiet. */
  private readonly reachRecorders = new Map<string, (event: ChatEvent) => void>();
  /** A started chat's own emit, which first publishes what it held back until the chat said something. */
  private readonly providerEmits = new Map<string, (event: ChatEvent) => void>();
  /** Settles the wait of `firstEvent` for a chat that has not published anything yet. */
  private readonly firstEvents = new Map<string, { promise: Promise<void>; settle: () => void }>();
  /** The chats the user stopped a reply in: the end of that reply shows as Stopped, whatever the provider calls it. */
  private readonly stopping = new Set<string>();
  /** The chats started with memory off; the choice is the chat's for as long as it is open. */
  private readonly memoryOffChats = new Set<string>();
  /** Each open chat's lines as its events show them, so it goes quiet only when its record can open it again. */
  private readonly lines = new Map<string, ChatLines>();
  /** Open chats gone quiet: only this and their reach are held until they are opened again. */
  private readonly quiet = new Map<string, QuietChat>();
  /** Quiet chats being opened again from their saved record; a lock meanwhile stops the opening, saying why. */
  private readonly waking = new Map<string, Opening>();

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
  ) {}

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
  resume(chatId: string, provider: ChatProvider, point: ProviderChatResume, saved: readonly ChatEvent[] = [], ownWords: string | null = null): Promise<void> {
    return this.reopenChat(chatId, provider, point, saved, ownWords, null);
  }

  /** Opens a saved chat again; a quiet chat that cannot open stays quiet, so its next message or change tries again. */
  private async reopenChat(chatId: string, provider: ChatProvider, point: ProviderChatResume, saved: readonly ChatEvent[], ownWords: string | null, quiet: QuietChat | null): Promise<void> {
    const resumer = this.resumers[provider];
    if (!resumer) throw new Error(`${PROVIDER_NAMES[provider]} chats cannot continue after a restart yet. Start a new chat to carry on.`);
    if (this.resuming.has(chatId)) throw new Error('This chat is already continuing.');
    if (this.isRunning(chatId)) throw new Error('A reply is still running in this chat.');
    this.close(chatId);
    const state = { closed: false };
    this.resuming.set(chatId, state);
    let paused: PausedChat | null = null;
    try {
      const emit = this.emitter(chatId, applyChatEvents(newTranscript(provider), saved.map(withoutPictures)), chatLines(saved));
      const rules = savedRules(saved);
      this.rules?.begin(chatId, rules.mode ?? 'ask', emit, rules.passes);
      this.options.reaches?.begin(chatId, savedReach(saved));
      this.reachRecorders.set(chatId, emit);
      if (savedMemoryOff(saved)) this.memoryOffChats.add(chatId);
      const firstMessage = saved.find((e): e is Extract<ChatEvent, { type: 'user_message' }> => e.type === 'user_message')?.text ?? null;
      const chat = await resumer(chatId, emit, { ...point, lines: chatLines(saved), firstMessage });
      if (state.closed) {
        chat.close();
        throw new Error('This chat was closed.');
      }
      this.providers.set(chatId, provider);
      this.chats.set(chatId, chat);
      if (!quiet) this.publish({ chatId, event: { type: 'continued' } });
      if (quiet?.context) this.contexts.set(chatId, quiet.context);
      if (quiet?.first) this.firstMessages.set(chatId, { ...quiet.first, sent: null });
      paused = pausedChat(saved);
      if (paused) void this.carryOn(chatId, provider, { id: chatId, name: chatTitleNow(chatId, chatName(provider, firstMessage)) }, paused, ownWords);
      else this.idleFrom(chatId);
    } catch (err) {
      this.forget(chatId);
      if (quiet && !state.closed) {
        this.options.reaches?.begin(chatId, savedReach(saved));
        this.quiet.set(chatId, quiet);
      }
      throw err;
    } finally {
      this.resuming.delete(chatId);
    }
    if (ownWords !== null && paused === null) await this.send(chatId, ownWords);
  }

  /** Asks again what was waiting, then tells the agent Conduit restarted; a failure is noted in the chat. */
  private async carryOn(chatId: string, provider: ChatProvider, chat: ChatRef, paused: PausedChat, ownWords: string | null): Promise<void> {
    const stop = new AbortController();
    this.carrying.set(chatId, stop);
    const emit = this.emitters.get(chatId)!;
    try {
      const asked: AskedAgain[] = [];
      for (const question of paused.questions) {
        const again = this.options.askAgain
          ? await this.options.askAgain(chat, provider, question, emit, stop.signal)
          : { question, result: 'cannot' as const, message: CANNOT_ASK_AGAIN };
        if (again === null || stop.signal.aborted) return;
        asked.push(again);
      }
      const lock = paused.lock;
      const asSent = lock
        ? vaultPauseNote(lock, paused.sessions, this.options.isVaultOpen?.(lock.vault.id) ?? false, ownWords)
        : restartNote(asked, ownWords);
      const text = ownWords ?? CONTINUED;
      this.told.set(chatId, { asSent, text, context: lock ? VAULT_PAUSE_LABEL : RESTART_LABEL });
      this.carrying.delete(chatId);
      await this.open(chatId).send(asSent, text);
    } catch (err) {
      if (!stop.signal.aborted) emit({ type: 'notice', text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (this.carrying.get(chatId) === stop) this.carrying.delete(chatId);
      this.told.delete(chatId);
    }
  }

  /** The provider process of a chat with no reply running stops after a while; the next message starts it again. */
  private idleFrom(chatId: string): void {
    this.stillBusy(chatId);
    const chat = this.chats.get(chatId);
    if (!chat?.suspend) return;
    const timer = setTimeout(() => {
      this.idle.delete(chatId);
      if (this.chats.get(chatId) !== chat || chat.running || this.carrying.has(chatId)) return;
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
      context: this.contexts.get(chatId) ?? null,
      first: this.firstMessages.get(chatId) ?? null,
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
        if (this.quiet.get(chatId) !== quiet) throw new Error('This chat was closed.');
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
    this.onStart(chatId, provider);
    if (options.context) this.contexts.set(chatId, options.context);
    this.firstMessages.set(chatId, { context: options.context ?? null, memories: null, sent: null });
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
    this.chats.set(chatId, factory(chatId, emit, { model: options.model ?? null, effort: options.effort ?? null }));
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
      if (event.type === 'user_message') this.stopping.delete(chatId);
      if (event.type === 'turn_ended' && this.stopping.delete(chatId)) {
        emit({ type: 'turn_ended', outcome: 'done' });
        emit({ type: 'notice', text: STOPPED_NOTE });
        return;
      }
      const shown = this.shown(chatId, event);
      const current = this.transcripts.get(chatId);
      // The host reads its transcript for rewinds and names, never for pictures.
      if (current) this.transcripts.set(chatId, applyChatEvent(current, withoutPictures(shown)));
      const kept = this.lines.get(chatId);
      if (kept) this.lines.set(chatId, applyLineEvent(kept, shown));
      if (event.type === 'user_message') this.stillBusy(chatId);
      if (event.type === 'turn_ended') this.idleFrom(chatId);
      this.publish({ chatId, event: shown });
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
    }
  }

  /** The chat takes messages here: running, waiting for one, or quiet and opened again by its next one. */
  isOpen(chatId: string): boolean {
    // One closed while it opens again is in `waking` until its provider answers, but takes no more messages.
    return this.chats.has(chatId) || this.quiet.has(chatId) || (this.waking.has(chatId) && this.resuming.get(chatId)?.closed === false);
  }

  /** A reply is in flight in this chat. */
  isRunning(chatId: string): boolean {
    return this.chats.get(chatId)?.running ?? false;
  }

  /** A reply is in flight, or the chat is asking again what waited before a restart. */
  isWorking(chatId: string): boolean {
    return this.isRunning(chatId) || this.carrying.has(chatId);
  }

  /** The chats working now, each by its current name. */
  workingChats(): ChatRef[] {
    return this.openChats()
      .filter((chatId) => this.isWorking(chatId))
      .map((chatId) => {
        const first = this.transcripts.get(chatId)?.messages.find((m) => m.role === 'user');
        return { id: chatId, name: chatTitleNow(chatId, chatName(this.providers.get(chatId)!, first?.role === 'user' ? first.text : null)) };
      });
  }

  /** The chats open here, quiet ones included. */
  openChats(): string[] {
    return [...new Set([...this.chats.keys(), ...this.quiet.keys(), ...this.waking.keys()])].filter((chatId) => this.isOpen(chatId));
  }

  /**
   * A vault the chat uses locked: the chat records why, then stops like a chat Conduit closed under,
   * its questions taken down. Continue opens it again. False when the chat is not open here.
   */
  pause(chatId: string, why: VaultLockPause): boolean {
    // A quiet chat, or one opening again: the lock wins, so it never opens on a vault that locked meanwhile.
    const opening = this.waking.get(chatId);
    if (!this.chats.has(chatId) && (opening || this.quiet.has(chatId))) {
      if (opening) opening.stopped = lockedWords(why);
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

  async send(chatId: string, text: string): Promise<void> {
    const chat = await this.awake(chatId);
    if (this.carrying.has(chatId)) throw new Error(CARRYING_ON);
    const first = this.firstMessages.get(chatId);
    if (!first) return chat.send(text, text);
    const block = this.memoryBlockOf(chatId, first);
    const own = first.context ? withContext(first.context, text) : text;
    const asSent = block === null ? own : `${block}\n\n${own}`;
    if (asSent === text) {
      this.firstMessages.delete(chatId);
      return chat.send(text, text);
    }
    first.sent = { asSent, text };
    try {
      await chat.send(asSent, text);
    } finally {
      first.sent = null;
    }
  }

  /** Loads the chat's memories once and tells the chat how many it got; a failure gives none, and says so. */
  private memoryBlockOf(chatId: string, first: FirstMessage): string | null {
    if (this.isMemoryOff(chatId)) return MEMORY_OFF_LINE;
    if (!this.options.memories) return null;
    if (first.memories) return first.memories.block;
    let loaded: BlockMemories;
    try {
      loaded = this.options.memories(chatId);
    } catch (err) {
      console.warn('[chats] could not read memories for a new chat', { name: err instanceof Error ? err.name : 'Error' });
      loaded = UNREADABLE;
    }
    first.memories = { block: memoryBlock(loaded) };
    if (first.memories.block !== null) {
      const { count, leftOut, locked, unreadable, unreadVaults, failed } = loaded;
      (this.reachRecorders.get(chatId) ?? this.emitters.get(chatId))?.({
        type: 'memories_loaded', count, locked, unreadable, ...(leftOut > 0 ? { leftOut } : {}), ...(unreadVaults ? { unreadVaults } : {}), ...(failed ? { failed } : {}),
      });
    }
    return first.memories.block;
  }

  /** The first message as the user wrote it, with the context's label; the context is then told. */
  private shown(chatId: string, event: ChatEvent): ChatEvent {
    const told = this.told.get(chatId);
    if (event.type === 'user_message' && told && event.text === told.asSent) {
      this.told.delete(chatId);
      return { ...event, text: told.text, context: told.context };
    }
    const first = this.firstMessages.get(chatId);
    if (event.type !== 'user_message' || !first?.sent || event.text !== first.sent.asSent) return event;
    this.firstMessages.delete(chatId);
    return { ...event, text: first.sent.text, ...(first.context ? { context: contextLabel(first.context) } : {}) };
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
    if (first) this.firstMessages.set(chatId, { context: this.contexts.get(chatId) ?? null, memories: null, sent: null });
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
    if (chat.running) throw new Error('Wait for the reply to finish, then rewind.');
    if (this.carrying.has(chatId)) throw new Error(CARRYING_ON);
    return chat;
  }

  /** Stops the chat's running reply: it ends as done with a short note, and the chat takes the next message. */
  async interrupt(chatId: string): Promise<void> {
    if (this.quiet.has(chatId) && !this.waking.has(chatId)) return;
    const chat = this.open(chatId);
    if (chat.running) this.stopping.add(chatId);
    try {
      await chat.interrupt();
    } catch (err) {
      this.stopping.delete(chatId);
      throw err;
    }
  }

  private open(chatId: string): ProviderChat {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('This chat is not open.');
    return chat;
  }

  close(chatId: string, reason?: 'archive'): void {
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
    if (resuming) resuming.closed = true;
    this.carrying.get(chatId)?.abort();
    this.forget(chatId, { detach: reason === 'archive' });
    chat?.close();
  }

  private forget(chatId: string, { keepReach = false, detach = false }: { keepReach?: boolean; detach?: boolean } = {}): void {
    this.firstEvents.get(chatId)?.settle();
    this.firstEvents.delete(chatId);
    this.chats.delete(chatId);
    this.firstMessages.delete(chatId);
    this.providers.delete(chatId);
    this.transcripts.delete(chatId);
    this.lines.delete(chatId);
    const emit = this.emitters.get(chatId);
    if (emit && (keepReach || detach)) this.detached.add(emit);
    this.emitters.delete(chatId);
    this.contexts.delete(chatId);
    this.held.delete(chatId);
    this.carrying.delete(chatId);
    this.told.delete(chatId);
    this.stillBusy(chatId);
    this.rules?.end(chatId);
    this.reachRecorders.delete(chatId);
    this.providerEmits.delete(chatId);
    this.memoryOffChats.delete(chatId);
    this.stopping.delete(chatId);
    // In the same turn as the chat's close, so no request of its token runs between with no reach.
    if (!keepReach) this.options.reaches?.end(chatId);
    this.options.ended?.(chatId);
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys(), ...this.resuming.keys(), ...this.quiet.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return [...this.chats.values()].filter((c) => c.running).length;
  }
}
