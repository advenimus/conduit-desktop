// Whether anyone on this computer works in Full auto: asked once, at the first start after the update
// that locked it, when the settings themselves do not show it.

import { savedRules } from '../chats/chat-approvals.js';
import type { SavedChats } from '../chats/saved-chats.js';
import { readScheduledChat } from '../scheduled/scheduled-chat.js';
import type { ScheduledChatsStore } from '../scheduled/scheduler.js';

type Saved = Pick<SavedChats, 'some'>;
type Scheduled = Pick<ScheduledChatsStore, 'load'>;

/** Any account's chats count, paused and archived ones too. Chats that cannot be read answer no, so Full auto stays locked. */
export async function fullAutoInChats(saved: Saved, scheduled: Scheduled): Promise<boolean> {
  return (await answerOf(() => inScheduledChats(scheduled))) || answerOf(() => saved.some((chat) => savedRules(chat.events).mode === 'full_auto'));
}

const inScheduledChats = async (scheduled: Scheduled): Promise<boolean> => (await scheduled.load()).some((raw) => readScheduledChat(raw)?.approvalMode === 'full_auto');

async function answerOf(look: () => Promise<boolean>): Promise<boolean> {
  try {
    return await look();
  } catch (err) {
    console.warn('[agent-rules] some chats could not be read to see whether Full auto was in use', { name: err instanceof Error ? err.name : 'Error' });
    return false;
  }
}
