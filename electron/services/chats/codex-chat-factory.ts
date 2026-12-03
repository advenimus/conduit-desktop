// A Codex chat in the chat host. Its thread on the shared Codex app-server opens with the first
// message, as a Claude chat's process starts with its first message; a refusal (no Codex, a version
// too old, settings Codex did not accept) rejects that message with the reason.

import type { ChatEvent } from './chat-events.js';
import type { ProviderChat, ProviderChatFactory, ProviderChatResumer } from './chat-host.js';

export interface CodexChatOpener {
  start(options: { model: string | null; onEvent: (event: ChatEvent) => void }): Promise<ProviderChat>;
}

const CLOSED = 'This chat was closed.';

class OpensOnFirstMessage implements ProviderChat {
  private chat: ProviderChat | null = null;
  private opening: Promise<ProviderChat> | null = null;
  private closed = false;

  constructor(private readonly open: () => Promise<ProviderChat>) {}

  get running(): boolean {
    return this.opening !== null || (this.chat?.running ?? false);
  }

  async send(text: string): Promise<void> {
    if (this.closed) throw new Error(CLOSED);
    const chat = this.chat ?? (await this.opened());
    await chat.send(text);
  }

  async interrupt(): Promise<void> {
    await this.chat?.interrupt();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.chat?.close();
  }

  private async opened(): Promise<ProviderChat> {
    this.opening ??= this.open();
    try {
      const chat = await this.opening;
      if (this.closed) {
        chat.close();
        throw new Error(CLOSED);
      }
      this.chat = chat;
      return chat;
    } finally {
      this.opening = null;
    }
  }
}

export function codexChatFactory(chats: CodexChatOpener): ProviderChatFactory {
  return (_chatId, emit, { model }) => new OpensOnFirstMessage(() => chats.start({ model, onEvent: emit }));
}

export interface CodexChatResumeOpener {
  resume(options: { threadId: string; model: string | null; onEvent: (event: ChatEvent) => void }): Promise<{ chat: ProviderChat }>;
}

/** A saved Codex chat opens its thread again at once, so a refusal shows before the user types. */
export function codexChatResumer(chats: CodexChatResumeOpener): ProviderChatResumer {
  return async (_chatId, emit, { conversationId, model }) => (await chats.resume({ threadId: conversationId, model, onEvent: emit })).chat;
}
