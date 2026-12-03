// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import { applyChatEvent, newTranscript, type ChatEvent, type ChatEventEnvelope, type ChatProvider, type ChatTranscript } from './chat-events.js';
import { contextLabel, withContext, type ChatContext } from './chat-context.js';
import { keepsModel } from './chat-models.js';
import { rewindPlan, type RewindPlan } from './rewind-plan.js';
import { shownMessageIndex } from './chat-rewind.js';
import { ALL_OPEN_VAULTS, reachRefusal, type VaultReach } from './vault-reach.js';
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
}

/** Opens a saved chat's conversation again with the provider; rejects with a message for the user when it cannot. */
export type ProviderChatResumer = (chatId: string, emit: (event: ChatEvent) => void, resume: ProviderChatResume) => Promise<ProviderChat>;

export interface ChatStartOptions {
  /** The model to start on; absent or null leaves the choice to the provider. */
  model?: string | null;
  /** Told to the chat ahead of the user's first message. */
  context?: ChatContext;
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
  /** Events of new chats held until the chat publishes its first, so a chat that never says anything is never saved. */
  private readonly held = new Map<string, ChatEvent[]>();

  constructor(
    private readonly factories: Partial<Record<ChatProvider, ProviderChatFactory>>,
    private readonly publish: (envelope: ChatEventEnvelope) => void,
    private readonly newId: () => string = randomUUID,
    /** Told of each new chat before its provider chat exists, so nothing it publishes comes first. */
    private readonly onStart: (chatId: string, provider: ChatProvider) => void = () => {},
    private readonly resumers: Partial<Record<ChatProvider, ProviderChatResumer>> = {},
    private readonly options: ChatHostOptions = NO_REWIND_OPTIONS,
  ) {}

  /**
   * Opens a saved chat again under its own id, on the provider's saved conversation; a chat still
   * here whose provider stopped is replaced. The caller names the chat to the saved chats first.
   */
  async resume(
    chatId: string,
    provider: ChatProvider,
    point: ProviderChatResume,
    /** What the saved chat recorded that holds on: the vaults it reaches (absent: every open vault). */
    saved: { reach?: VaultReach } = {},
  ): Promise<void> {
    const resumer = this.resumers[provider];
    if (!resumer) throw new Error(`${PROVIDER_NAMES[provider]} chats cannot continue after a restart yet. Start a new chat to carry on.`);
    if (this.resuming.has(chatId)) throw new Error('This chat is already continuing.');
    if (this.isRunning(chatId)) throw new Error('A reply is still running in this chat.');
    this.close(chatId);
    const state = { closed: false };
    this.resuming.set(chatId, state);
    this.options.reaches?.begin(chatId, saved.reach ?? ALL_OPEN_VAULTS);
    let started = false;
    try {
      const chat = await resumer(chatId, (event) => this.publish({ chatId, event }), point);
      if (state.closed) {
        chat.close();
        throw new Error('This chat was closed.');
      }
      this.providers.set(chatId, provider);
      this.chats.set(chatId, chat);
      started = true;
    } finally {
      this.resuming.delete(chatId);
      if (!started) this.options.reaches?.end(chatId);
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
    this.transcripts.set(chatId, newTranscript(provider));
    this.options.reaches?.begin(chatId, reach);
    this.held.set(chatId, reach.kind === 'all' ? [] : [{ type: 'vault_reach', reach }]);
    const emit = (event: ChatEvent) => {
      this.releaseHeld(chatId);
      const shown = this.shown(chatId, event);
      const transcript = this.transcripts.get(chatId);
      if (transcript) this.transcripts.set(chatId, applyChatEvent(transcript, shown));
      this.publish({ chatId, event: shown });
    };
    this.emitters.set(chatId, emit);
    this.chats.set(chatId, factory(chatId, emit, { model: options.model ?? null }));
    return chatId;
  }

  private releaseHeld(chatId: string): void {
    const held = this.held.get(chatId);
    if (!held) return;
    this.held.delete(chatId);
    for (const event of held) this.publish({ chatId, event });
  }

  /** The chat's next requests reach only these vaults; a request already running keeps the vault it chose. */
  setReach(chatId: string, reach: VaultReach): void {
    this.open(chatId);
    const refusal = reachRefusal(this.providerOf(chatId), reach);
    if (refusal) throw new Error(refusal);
    this.options.reaches?.set(chatId, reach);
    const event: ChatEvent = { type: 'vault_reach', reach };
    const held = this.held.get(chatId);
    if (held) held.push(event);
    else this.publish({ chatId, event });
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
    await chat.rewind!(messageId, part);
    this.emitters.get(chatId)!({ type: 'rewound', id: part, messageId, at: this.options.now() });
    const context = this.contexts.get(chatId);
    if (first && context) this.firstMessages.set(chatId, { context, sent: null });
    if (closeSessions && plan.sessions.length > 0) await this.options.closeSessions(plan.sessions);
  }

  /** Shows the hidden part again and the agent remembers it; what followed its marker becomes the hidden part. */
  async switchBack(chatId: string, part: string): Promise<void> {
    const chat = this.rewindable(chatId);
    const shown = this.transcripts.get(chatId)?.messages.some((m) => m.role === 'part' && m.id === part) ?? false;
    if (!shown) throw new Error('That hidden part is not in the chat any more.');
    await chat.switchBack!(part);
    this.emitters.get(chatId)!({ type: 'switched_back', id: part, at: this.options.now() });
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
    this.chats.delete(chatId);
    this.firstMessages.delete(chatId);
    this.providers.delete(chatId);
    this.transcripts.delete(chatId);
    this.emitters.delete(chatId);
    this.contexts.delete(chatId);
    this.held.delete(chatId);
    chat?.close();
    // After the chat closed, so its token no longer runs anything when its reach is gone.
    this.options.reaches?.end(chatId);
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys(), ...this.resuming.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return [...this.chats.values()].filter((c) => c.running).length;
  }
}
