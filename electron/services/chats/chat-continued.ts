// The saved chat a new chat continues, with a summary of it: checked to be one the viewer can see, and
// named to the saved chats so the pointer to the new chat is saved with it even when it is not open.

import type { ChatContext } from './chat-context.js';
import type { ContinuedFrom } from './chat-host.js';
import { chatName } from './chat-name.js';
import type { SavedChats } from './saved-chats.js';

const GONE = 'The chat to continue is no longer here.';

/** The chat a context's summary is of; undefined when the context names none. Rejects with a message for the user. */
export async function continuedFrom(saved: Pick<SavedChats, 'list' | 'begin'>, viewerId: string | null, context: ChatContext | undefined): Promise<ContinuedFrom | undefined> {
  if (context?.kind !== 'carry_over' || context.chatId === undefined) return undefined;
  const found = (await saved.list(viewerId)).chats.find((c) => c.header.chatId === context.chatId);
  if (!found) throw new Error(GONE);
  saved.begin(found.header);
  const { provider } = found.header;
  return { chatId: context.chatId, provider, name: found.title ?? chatName(provider, null) };
}
