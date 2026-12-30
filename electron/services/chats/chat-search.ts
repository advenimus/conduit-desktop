// Search over the signed-in account's saved chats. A chat's words (its title, the user's messages and
// the agent's replies, as saved: scrubbed of secrets) are decrypted once and kept in memory, keyed by
// the chat's last activity, so each keystroke searches memory and only a chat that changed is read
// again. Chats outside the account's list are dropped from memory on every search.

import type { ChatEvent } from './chat-events.js';
import type { SavedChats } from './saved-chats.js';

/** A chat the query found; `snippet` shows where in its words the query matched, null when its title already shows it. */
export interface ChatHit {
  chatId: string;
  snippet: string | null;
}

export interface ChatSearch {
  /** The ids of the viewer's chats holding every word of the query, in the list's order. */
  search(query: string, viewerId: string | null): Promise<string[]>;
  /** The same chats, each with the words around the first match. */
  hits(query: string, viewerId: string | null): Promise<ChatHit[]>;
  /** How many chats' words are held in memory. */
  size(): number;
}

interface Indexed {
  readonly updatedAt: number;
  readonly words: string;
}

const SNIPPET_BEFORE = 24;
const SNIPPET_AFTER = 56;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words around the first place any term matches, on one line and cut with an ellipsis; null when none matches. */
export function snippetOf(text: string, terms: readonly string[]): string | null {
  if (terms.length === 0) return null;
  const found = new RegExp(terms.map(escapeRegExp).join('|'), 'i').exec(text);
  if (!found) return null;
  let start = Math.max(0, found.index - SNIPPET_BEFORE);
  let end = Math.min(text.length, found.index + found[0].length + SNIPPET_AFTER);
  // Cut between words, not inside one.
  if (start > 0 && /\S/.test(text[start - 1]) && text.slice(start, found.index).includes(' ')) start += text.slice(start, found.index).search(/\s/);
  if (end < text.length && /\S/.test(text[end])) {
    const space = text.lastIndexOf(' ', end);
    if (space > found.index + found[0].length) end = space;
  }
  const line = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${line}${end < text.length ? '…' : ''}`;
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
    const words = chat ? wordsOf(chat.events) : '';
    index.set(chatId, { updatedAt, words });
    return words;
  };

  const hits = async (query: string, viewerId: string | null): Promise<ChatHit[]> => {
    const terms = query.split(/\s+/).filter(Boolean);
    const matchers = terms.map((t) => new RegExp(escapeRegExp(t), 'i'));
    const { chats } = await saved.list(viewerId);
    const listed = new Set(chats.map((c) => c.header.chatId));
    for (const chatId of [...index.keys()]) if (!listed.has(chatId)) index.delete(chatId);
    const found: ChatHit[] = [];
    for (const chat of chats) {
      const title = chat.title ?? '';
      const words = await wordsFor(chat.header.chatId, chat.updatedAt, viewerId);
      if (!matchers.every((m) => m.test(title) || m.test(words))) continue;
      found.push({ chatId: chat.header.chatId, snippet: matchers.every((m) => m.test(title)) ? null : snippetOf(words, terms) });
    }
    return found;
  };

  return {
    search: async (query, viewerId) => (await hits(query, viewerId)).map((hit) => hit.chatId),
    hits,
    size: () => index.size,
  };
}
