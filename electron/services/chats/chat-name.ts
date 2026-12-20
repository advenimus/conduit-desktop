// How a question names the chat that asks: after the chat's first message, cut short.

import type { ChatProvider } from './chat-events.js';

const NAME_MAX = 50;
const TRAILING_PUNCTUATION = /[\s.,;:!?…]+$/;
const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

/** A title taken from a sentence drops its closing punctuation: "Check db-01." is "Check db-01". */
export function bareTitle(text: string): string {
  return text.replace(TRAILING_PUNCTUATION, '') || text;
}

/**
 * `text` cut to at most `max` UTF-16 units on a word: at its last whitespace within the first `max` + 1, so
 * a word ending at `max` stays whole, or at `max` when one word runs past it (never inside a surrogate pair).
 * No closing punctuation is left.
 */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.slice(0, max + 1).search(/\s\S*$/);
  const end = space > 0 ? space : /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max;
  return bareTitle(text.slice(0, end).trimEnd());
}

/** A title taken from a message: whole when it fits in `max`, else cut on a word with "…" after it. */
export function messageTitle(text: string, max: number): string {
  return text.length > max ? `${cutAtWord(text, max)}…` : bareTitle(text);
}

export function chatName(provider: ChatProvider, firstMessage: string | null): string {
  const text = (firstMessage ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') return `${PROVIDER_NAMES[provider]} chat`;
  return messageTitle(text, NAME_MAX);
}
