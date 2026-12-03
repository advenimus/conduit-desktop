// The vault reach of each chat open here, by chat id. The chat host keeps it as chats start, change
// and close; the main process reads it for every request a chat's token sends.

import type { VaultReach } from './vault-reach.js';

export class ChatReaches {
  private readonly byChat = new Map<string, VaultReach>();

  begin(chatId: string, reach: VaultReach): void {
    this.byChat.set(chatId, reach);
  }

  set(chatId: string, reach: VaultReach): void {
    if (this.byChat.has(chatId)) this.byChat.set(chatId, reach);
  }

  /** The chat's reach; null for a chat that is not open here, or no chat. */
  of(chatId: string | null | undefined): VaultReach | null {
    return (chatId && this.byChat.get(chatId)) || null;
  }

  end(chatId: string): void {
    this.byChat.delete(chatId);
  }
}

export const chatReaches = new ChatReaches();
