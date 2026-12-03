// How a question names the chat that asks: after the chat's first message, cut short.

import type { ChatProvider } from './chat-events.js';

const NAME_MAX = 50;
const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

export function chatName(provider: ChatProvider, firstMessage: string | null): string {
  const text = (firstMessage ?? '').replace(/\s+/g, ' ').trim();
  if (text === '') return `${PROVIDER_NAMES[provider]} chat`;
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX).trimEnd()}…` : text;
}
