// The chats this computer runs, whatever their provider. Each chat has its own provider chat (for
// Claude, its own Claude Code process); every event a chat emits is published with its chat id.

import { randomUUID } from 'node:crypto';
import type { ChatEvent, ChatEventEnvelope, ChatProvider } from './chat-events.js';

/** One chat on one provider. Implemented per provider; emits ChatEvents through the factory's emit. */
export interface ProviderChat {
  /**
   * Sends the user's message; rejects with a message for the user when the chat cannot take it. It may
   * settle when the provider took the message (Claude) or when the reply ended (Codex); the reply
   * itself arrives as events either way.
   */
  send(text: string): Promise<void>;
  /** Stops the running reply, if any. */
  interrupt(): Promise<void>;
  /** Ends the provider process and anything the chat holds. */
  close(): void;
  /** A reply is in flight. */
  readonly running: boolean;
}

export type ProviderChatFactory = (chatId: string, emit: (event: ChatEvent) => void) => ProviderChat;

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

export class ChatHost {
  private readonly chats = new Map<string, ProviderChat>();

  constructor(
    private readonly factories: Partial<Record<ChatProvider, ProviderChatFactory>>,
    private readonly publish: (envelope: ChatEventEnvelope) => void,
    private readonly newId: () => string = randomUUID,
    /** Told of each new chat before its provider chat exists, so nothing it publishes comes first. */
    private readonly onStart: (chatId: string, provider: ChatProvider) => void = () => {},
  ) {}

  start(provider: ChatProvider): string {
    const factory = this.factories[provider];
    if (!factory) throw new Error(`${PROVIDER_NAMES[provider]} chats are not available in this version of Conduit.`);
    const chatId = this.newId();
    this.onStart(chatId, provider);
    this.chats.set(chatId, factory(chatId, (event) => this.publish({ chatId, event })));
    return chatId;
  }

  isOpen(chatId: string): boolean {
    return this.chats.has(chatId);
  }

  async send(chatId: string, text: string): Promise<void> {
    await this.open(chatId).send(text);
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
    this.chats.delete(chatId);
    chat?.close();
  }

  closeAll(): void {
    for (const chatId of [...this.chats.keys()]) this.close(chatId);
  }

  runningTurns(): number {
    return [...this.chats.values()].filter((c) => c.running).length;
  }
}
