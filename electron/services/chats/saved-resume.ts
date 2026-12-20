// A saved chat as Continue opens it again: its record as the account sees it, without its pictures
// (nothing that opens a chat reads them), the conversation it picks up on, and the chat named to the
// saved chats, so what it says next is saved with it.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import type { ProviderChatResume } from './chat-host.js';
import { resumePoint } from './chat-record.js';
import type { SavedChats } from './saved-chats.js';

export const CHAT_NOT_FOUND = 'This chat was not found.';
const CANNOT_CONTINUE = 'This chat cannot continue. Start a new chat to carry on.';

export interface SavedResume {
  readonly provider: ChatProvider;
  readonly point: ProviderChatResume;
  readonly saved: readonly ChatEvent[];
}

export async function savedResume(saved: Pick<SavedChats, 'read' | 'begin'>, chatId: string, viewerId: string | null): Promise<SavedResume> {
  const chat = await saved.read(chatId, viewerId, { pictures: false });
  if (!chat) throw new Error(CHAT_NOT_FOUND);
  // A skipped event may have narrowed the vaults or revoked a more permissive approval mode.
  if (chat.skipped > 0) throw new Error('Part of this chat could not be read. Start a new chat to carry on safely.');
  const point = resumePoint(chat.events);
  if (!point) throw new Error(CANNOT_CONTINUE);
  saved.begin(chat.header);
  return { provider: chat.header.provider, point, saved: chat.events };
}
