// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import type { ChatEvent, ChatEventEnvelope, ChatProvider } from './chat-events.js';
import { contextLabel, withContext, type ChatContext } from './chat-context.js';
import { keepsModel } from './chat-models.js';
import type { ApprovalMode } from '../ai/approval-mode.js';
import type { AssetPass, ChatApprovals } from './chat-approvals.js';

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
}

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
  /** The approval mode the chat starts in; absent: Ask, the mode that asks most. */
  approvalMode?: ApprovalMode;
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
  /** Saved chats being opened again; closing one meanwhile marks it, so it closes once open. */
  private readonly resuming = new Map<string, { closed: boolean }>();

  constructor(
    private readonly factories: Partial<Record<ChatProvider, ProviderChatFactory>>,
    private readonly publish: (envelope: ChatEventEnvelope) => void,
    private readonly newId: () => string = randomUUID,
    /** Told of each new chat before its provider chat exists, so nothing it publishes comes first. */
    private readonly onStart: (chatId: string, provider: ChatProvider) => void = () => {},
    private readonly resumers: Partial<Record<ChatProvider, ProviderChatResumer>> = {},
    /** Each chat's approval mode and answers, read by its tool approval and by the main process's check. */
    private readonly rules?: Pick<ChatApprovals, 'begin' | 'setMode' | 'end'>,
  ) {}

  /**
   * Opens a saved chat again under its own id, on the provider's saved conversation; a chat still
   * here whose provider stopped is replaced. The caller names the chat to the saved chats first.
   */
  async resume(
    chatId: string,
    provider: ChatProvider,
    point: ProviderChatResume,
    /** The approval mode and "This asset in this chat" answers the saved chat recorded; mode null: Ask. */
    saved: { mode: ApprovalMode | null; passes: readonly AssetPass[] } = { mode: null, passes: [] },
  ): Promise<void> {
    const resumer = this.resumers[provider];
    if (!resumer) throw new Error(`${PROVIDER_NAMES[provider]} chats cannot continue after a restart yet. Start a new chat to carry on.`);
    if (this.resuming.has(chatId)) throw new Error('This chat is already continuing.');
    if (this.isRunning(chatId)) throw new Error('A reply is still running in this chat.');
    this.close(chatId);
    const state = { closed: false };
    this.resuming.set(chatId, state);
    let started = false;
    this.rules?.begin(chatId, saved.mode ?? 'ask', (event) => this.publish({ chatId, event }), saved.passes);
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
      if (!started) this.rules?.end(chatId);
    }
  }

  start(provider: ChatProvider, options: ChatStartOptions = {}): string {
    const factory = this.factories[provider];
    if (!factory) throw new Error(`${PROVIDER_NAMES[provider]} chats are not available in this version of Conduit.`);
    const chatId = this.newId();
    this.onStart(chatId, provider);
    if (options.context) this.firstMessages.set(chatId, { context: options.context, sent: null });
    this.providers.set(chatId, provider);
    const publish = (event: ChatEvent) => this.publish({ chatId, event: this.shown(chatId, event) });
    // The starting mode is recorded with the chat's first event, so a chat that never says anything is never saved.
    const held: ChatEvent[] = [];
    let quiet = true;
    const emit = (event: ChatEvent) => {
      if (quiet) {
        quiet = false;
        held.splice(0).forEach(publish);
      }
      publish(event);
    };
    this.rules?.begin(chatId, options.approvalMode ?? 'ask', (event) => (quiet ? held.push(event) : publish(event)));
    this.chats.set(chatId, factory(chatId, emit, { model: options.model ?? null }));
    return chatId;
  }

  /** Waiting questions stay waiting; the new mode decides the calls after it. */
  setApprovalMode(chatId: string, mode: ApprovalMode): void {
    this.open(chatId);
    this.rules?.setMode(chatId, mode);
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
    return { type: 'user_message', text: first.sent.text, context: contextLabel(first.context) };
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
    chat?.close();
    this.rules?.end(chatId);
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys(), ...this.resuming.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return [...this.chats.values()].filter((c) => c.running).length;
  }
}
