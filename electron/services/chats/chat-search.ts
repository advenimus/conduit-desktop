// Search over the signed-in account's saved chats. A chat's words (its title, the user's messages and
// the agent's replies, as saved: scrubbed of secrets) are decrypted once and kept in memory, keyed by
// the chat's last activity, so each keystroke searches memory and only a chat that changed is read
// again. Chats outside the account's list are dropped from memory on every search.

import type { ChatEvent } from './chat-events.js';
import type { SavedChats } from './saved-chats.js';

export interface ChatSearch {
  /** The ids of the viewer's chats holding every word of the query, in the list's order. */
  search(query: string, viewerId: string | null): Promise<string[]>;
  /** How many chats' words are held in memory. */
  size(): number;
}

interface Indexed {
  readonly updatedAt: number;
  readonly words: string;
}

function wordsOf(events: readonly ChatEvent[]): string {
  return events
    .flatMap((e) => (e.type === 'user_message' || e.type === 'text_delta' ? [e.text] : []))
    .join(' ');
}

export function createChatSearch(saved: Pick<SavedChats, 'list' | 'read'>): ChatSearch {
  const index = new Map<string, Indexed>();

  const wordsFor = async (chatId: string, updatedAt: number, viewerId: string | null): Promise<string> => {
    const known = index.get(chatId);
    if (known?.updatedAt === updatedAt) return known.words;
    const chat = await saved.read(chatId, viewerId, { pictures: false });
    const words = (chat ? wordsOf(chat.events) : '').toLowerCase();
    index.set(chatId, { updatedAt, words });
    return words;
  };

  return {
    async search(query, viewerId) {
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const { chats } = await saved.list(viewerId);
      const listed = new Set(chats.map((c) => c.header.chatId));
      for (const chatId of [...index.keys()]) if (!listed.has(chatId)) index.delete(chatId);
      const found: string[] = [];
      for (const chat of chats) {
        const text = `${(chat.title ?? '').toLowerCase()} ${await wordsFor(chat.header.chatId, chat.updatedAt, viewerId)}`;
        if (terms.every((t) => text.includes(t))) found.push(chat.header.chatId);
      }
      return found;
    },
    size: () => index.size,
  };
}
