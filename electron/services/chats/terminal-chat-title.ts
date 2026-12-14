// A terminal chat's title, as the desktop's chat list and a paired phone's list show it. Pure.

import type { ChatProvider } from './chat-events.js';

const TERMINAL_TITLES: Record<ChatProvider, string> = { claude: 'Claude Code in a terminal', codex: 'Codex in a terminal' };

export function terminalChatTitle(provider: ChatProvider): string {
  return TERMINAL_TITLES[provider];
}
