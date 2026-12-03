// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import { applyChatEvent, applyChatEvents, newTranscript, type ChatEvent, type ChatEventEnvelope, type ChatProvider, type ChatTranscript } from './chat-events.js';
import { contextLabel, withContext, type ChatContext } from './chat-context.js';
import { keepsModel } from './chat-models.js';
import { rewindPlan, type RewindPlan } from './rewind-plan.js';
import { shownMessageIndex } from './chat-rewind.js';
import { chatLines, type ChatLines } from './chat-lines.js';
import type { ApprovalMode } from '../ai/approval-mode.js';
import { savedRules, type ChatApprovals } from './chat-approvals.js';
import { ALL_OPEN_VAULTS, reachRefusal, savedReach, type VaultReach } from './vault-reach.js';
import type { ChatReaches } from './chat-reach.js';

/** One chat on one provider. Implemented per provider; emits ChatEvents through the factory's emit. */
export interface ProviderChat {
  /**
   * Sends the user's message; rejects with a message for the user when the chat cannot take it. It may
   * settle when the provider took the message (Claude) or when the reply ended (Codex); the reply
   * itself arrives as events either way. `ownWords` is what the user typed, without any context
   * Conduit put ahead of it.
   */
  send(text: string, ownWords?: string): Promise<void>;
  /** Stops the running reply, if any. */
  interrupt(): Promise<void>;
  /** Ends the provider process and anything the chat holds. */
  close(): void;
  /** A reply is in flight. */
  readonly running: boolean;
  /** Changes the model for the next replies; absent when the provider keeps a chat on the model it started with. */
  setModel?(model: string): Promise<void>;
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
  /** Each open chat's vault reach, read by the main process for every request the chat sends. */
  reaches?: Pick<ChatReaches, 'begin' | 'set' | 'end'>;
}

const NO_REWIND_OPTIONS: ChatHostOptions = {
  now: () => Date.now(),
  closeSessions: async () => {},
};

export interface ProviderChatOptions {
  /** The model to start on; null leaves the choice to the provider. */
  model: string | null;
}

export type ProviderChatFactory = (chatId: string, emit: (event: ChatEvent) => void, options: ProviderChatOptions) => ProviderChat;

/** Where a saved chat picks up: its provider's conversation id and model, from its last `conversation` event. */
export interface ProviderChatResume {
  conversationId: string;
  model: string | null;
  /** The saved chat's lines: what the agent remembers now and what each hidden part keeps. */
  lines?: ChatLines;
}

/** Opens a saved chat's conversation again with the provider; rejects with a message for the user when it cannot. */
export type ProviderChatResumer = (chatId: string, emit: (event: ChatEvent) => void, resume: ProviderChatResume) => Promise<ProviderChat>;

export interface ChatStartOptions {
  /** The model to start on; absent or null leaves the choice to the provider. */
  model?: string | null;
  /** Told to the chat ahead of the user's first message. */
  context?: ChatContext;
  /** The approval mode the chat starts in; absent: Ask, the mode that asks most. */
  approvalMode?: ApprovalMode;
  /** The vaults the chat can reach; absent: every open vault, including vaults opened later. */
  reach?: VaultReach;
}

/** A context waiting for the chat's first message, and that message as the provider got it once sent. */
interface FirstMessage {
  context: ChatContext;
  sent: { asSent: string; text: string } | null;
}

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

export class ChatHost {
  private readonly chats = new Map<string, ProviderChat>();
  private readonly firstMessages = new Map<string, FirstMessage>();
  private readonly providers = new Map<string, ChatProvider>();
  /** What each open chat shows, folded from what it published, so a rewind is checked against it. */
  private readonly transcripts = new Map<string, ChatTranscript>();
  private readonly emitters = new Map<string, (event: ChatEvent) => void>();
  /** The context each chat was started with, told again after a rewind to before the first message. */
  private readonly contexts = new Map<string, ChatContext>();
  /** Saved chats being opened again; closing one meanwhile marks it, so it closes once open. */
  private readonly resuming = new Map<string, { closed: boolean }>();
  /** What a provider says while a chat goes back or switches, published after the marker. */
  private readonly held = new Map<string, ChatEvent[]>();
  /** How each chat records a change of its vault reach: with its first event while a new chat is quiet. */
  private readonly reachRecorders = new Map<string, (event: ChatEvent) => void>();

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
   */
  async resume(chatId: string, provider: ChatProvider, point: ProviderChatResume, saved: readonly ChatEvent[] = []): Promise<void> {
    const resumer = this.resumers[provider];
    if (!resumer) throw new Error(`${PROVIDER_NAMES[provider]} chats cannot continue after a restart yet. Start a new chat to carry on.`);
    if (this.resuming.has(chatId)) throw new Error('This chat is already continuing.');
    if (this.isRunning(chatId)) throw new Error('A reply is still running in this chat.');
    this.close(chatId);
    const state = { closed: false };
    this.resuming.set(chatId, state);
    try {
      const emit = this.emitter(chatId, applyChatEvents(newTranscript(provider), saved));
      const rules = savedRules(saved);
      this.rules?.begin(chatId, rules.mode ?? 'ask', emit, rules.passes);
      this.options.reaches?.begin(chatId, savedReach(saved));
      this.reachRecorders.set(chatId, emit);
      const chat = await resumer(chatId, emit, { ...point, lines: chatLines(saved) });
      if (state.closed) {
        chat.close();
        throw new Error('This chat was closed.');
      }
      this.providers.set(chatId, provider);
      this.chats.set(chatId, chat);
    } catch (err) {
      this.forget(chatId);
      throw err;
    } finally {
      this.resuming.delete(chatId);
    }
  }

  start(provider: ChatProvider, options: ChatStartOptions = {}): string {
    const factory = this.factories[provider];
    if (!factory) throw new Error(`${PROVIDER_NAMES[provider]} chats are not available in this version of Conduit.`);
    const reach = options.reach ?? ALL_OPEN_VAULTS;
    const refusal = reachRefusal(provider, reach);
    if (refusal) throw new Error(refusal);
    const chatId = this.newId();
    this.onStart(chatId, provider);
    if (options.context) {
      this.firstMessages.set(chatId, { context: options.context, sent: null });
      this.contexts.set(chatId, options.context);
    }
    this.providers.set(chatId, provider);
    const publish = this.emitter(chatId, newTranscript(provider));
    // The starting mode is recorded with the chat's first event, so a chat that never says anything is never saved.
    const waiting: ChatEvent[] = [];
    let quiet = true;
    const emit = (event: ChatEvent) => {
      if (quiet) {
        quiet = false;
        waiting.splice(0).forEach(publish);
      }
      publish(event);
    };
    const record = (event: ChatEvent) => (quiet ? waiting.push(event) : publish(event));
    this.rules?.begin(chatId, options.approvalMode ?? 'ask', record);
    this.options.reaches?.begin(chatId, reach);
    this.reachRecorders.set(chatId, record);
    if (reach.kind === 'chosen') record({ type: 'vault_reach', reach });
    this.chats.set(chatId, factory(chatId, emit, { model: options.model ?? null }));
    return chatId;
  }

  /** Waiting questions stay waiting; the new mode decides the calls after it. */
  setApprovalMode(chatId: string, mode: ApprovalMode): void {
    this.open(chatId);
    this.rules?.setMode(chatId, mode);
  }

  /** The chat's next requests reach only these vaults; a request already running keeps the vault it chose. */
  setReach(chatId: string, reach: VaultReach): void {
    this.open(chatId);
    const refusal = reachRefusal(this.providerOf(chatId), reach);
    if (refusal) throw new Error(refusal);
    this.options.reaches?.set(chatId, reach);
    this.reachRecorders.get(chatId)?.({ type: 'vault_reach', reach });
  }

  /** The chat's emit: what it shows is folded into its transcript, then published, unless held for a marker. */
  private emitter(chatId: string, transcript: ChatTranscript): (event: ChatEvent) => void {
    this.transcripts.set(chatId, transcript);
    const emit = (event: ChatEvent) => {
      const held = this.held.get(chatId);
      if (held) {
        held.push(event);
        return;
      }
      const shown = this.shown(chatId, event);
      const current = this.transcripts.get(chatId);
      if (current) this.transcripts.set(chatId, applyChatEvent(current, shown));
      this.publish({ chatId, event: shown });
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

  isOpen(chatId: string): boolean {
    return this.chats.has(chatId);
  }

  /** A reply is in flight in this chat. */
  isRunning(chatId: string): boolean {
    return this.chats.get(chatId)?.running ?? false;
  }

  /** The provider a chat started on; it never changes. */
  providerOf(chatId: string): ChatProvider {
    this.open(chatId);
    return this.providers.get(chatId)!;
  }

  async setModel(chatId: string, model: string): Promise<void> {
    const chat = this.open(chatId);
    if (!chat.setModel) throw new Error(keepsModel(this.providerOf(chatId)));
    await chat.setModel(model);
  }

  async send(chatId: string, text: string): Promise<void> {
    const chat = this.open(chatId);
    const first = this.firstMessages.get(chatId);
    if (!first) return chat.send(text, text);
    const asSent = withContext(first.context, text);
    first.sent = { asSent, text };
    try {
      await chat.send(asSent, text);
    } finally {
      first.sent = null;
    }
  }

  /** The first message as the user wrote it, with the context's label; the context is then told. */
  private shown(chatId: string, event: ChatEvent): ChatEvent {
    const first = this.firstMessages.get(chatId);
    if (event.type !== 'user_message' || !first?.sent || event.text !== first.sent.asSent) return event;
    this.firstMessages.delete(chatId);
    return { ...event, text: first.sent.text, context: contextLabel(first.context) };
  }

  /** What rewinding to before the message would change; null when the message is not shown. */
  rewindPlan(chatId: string, messageId: string): RewindPlan | null {
    this.open(chatId);
    const transcript = this.transcripts.get(chatId);
    return transcript ? rewindPlan(transcript, messageId) : null;
  }

  /**
   * Takes the chat back to before the user's message: the agent forgets the rest, which stays in the
   * chat as a hidden part. Nothing the agent did is undone; with `closeSessions`, the sessions opened
   * after that point close.
   */
  async rewind(chatId: string, messageId: string, { closeSessions }: { closeSessions: boolean }): Promise<void> {
    const chat = this.rewindable(chatId);
    const transcript = this.transcripts.get(chatId);
    const plan = transcript && rewindPlan(transcript, messageId);
    if (!transcript || !plan) throw new Error('That message is not in the chat any more.');
    const first = !transcript.messages.slice(0, shownMessageIndex(transcript, messageId)).some((m) => m.role === 'user');
    const part = this.newId();
    await this.moving(chatId, () => chat.rewind!(messageId, part), () => ({ type: 'rewound', id: part, messageId, at: this.options.now() }));
    const context = this.contexts.get(chatId);
    if (first && context) this.firstMessages.set(chatId, { context, sent: null });
    if (closeSessions && plan.sessions.length > 0) await this.options.closeSessions(plan.sessions);
  }

  /** Shows the hidden part again and the agent remembers it; what followed its marker becomes the hidden part. */
  async switchBack(chatId: string, part: string): Promise<void> {
    const chat = this.rewindable(chatId);
    const shown = this.transcripts.get(chatId)?.messages.some((m) => m.role === 'part' && m.id === part) ?? false;
    if (!shown) throw new Error('That hidden part is not in the chat any more.');
    await this.moving(chatId, () => chat.switchBack!(part), () => ({ type: 'switched_back', id: part, at: this.options.now() }));
  }

  private rewindable(chatId: string): ProviderChat {
    const chat = this.open(chatId);
    if (!chat.rewind || !chat.switchBack) throw new Error(`${PROVIDER_NAMES[this.providerOf(chatId)]} chats cannot be rewound in this version of Conduit.`);
    if (chat.running) throw new Error('Wait for the reply to finish, then rewind.');
    return chat;
  }

  async interrupt(chatId: string): Promise<void> {
    await this.open(chatId).interrupt();
  }

  private open(chatId: string): ProviderChat {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('This chat is not open.');
    return chat;
  }

  close(chatId: string): void {
    const chat = this.chats.get(chatId);
    const resuming = this.resuming.get(chatId);
    if (resuming) resuming.closed = true;
    this.forget(chatId);
    chat?.close();
  }

  private forget(chatId: string): void {
    this.chats.delete(chatId);
    this.firstMessages.delete(chatId);
    this.providers.delete(chatId);
    this.transcripts.delete(chatId);
    this.emitters.delete(chatId);
    this.contexts.delete(chatId);
    this.held.delete(chatId);
    this.rules?.end(chatId);
    this.reachRecorders.delete(chatId);
    // In the same turn as the chat's close, so no request of its token runs between with no reach.
    this.options.reaches?.end(chatId);
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys(), ...this.resuming.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return [...this.chats.values()].filter((c) => c.running).length;
  }
}
