import type { ChatProvider } from "./chatEvents";
import type { ChatListEntry } from "./chatGroups";
import type { ChatListItem } from "../stores/chatListStore";
import type { ChatSlot } from "../stores/chatStore";
import type { TerminalChat } from "../stores/terminalChatStore";

const TERMINAL_TITLES: Record<ChatProvider, string> = { claude: "Claude Code in a terminal", codex: "Codex in a terminal" };
export const UNTITLED = "New chat";

export function terminalChatTitle(provider: ChatProvider): string {
  return TERMINAL_TITLES[provider];
}

/** Running when a reply is in flight or a message is on its way; what this window holds is newer than the last list. */
function activityOf(item: ChatListItem, slot: ChatSlot | null): ChatListEntry["activity"] {
  const running = slot ? slot.pending !== null || slot.transcript.running : item.running;
  return running ? "running" : "idle";
}

export interface ChatSearchState {
  query: string;
  /** Saved chats that hold every word of the query. */
  matches: readonly string[];
}

/** The rows of the chat list: the saved chats and the terminal chats, only those a search found while searching. */
export function chatListEntries(
  items: readonly ChatListItem[],
  slotFor: (chatId: string) => ChatSlot | null,
  terminals: readonly TerminalChat[],
  search: ChatSearchState | null,
): ChatListEntry[] {
  const saved = items
    .filter((item) => !search || search.matches.includes(item.chatId))
    .map((item): ChatListEntry => ({
      id: item.chatId,
      kind: "native",
      provider: item.provider,
      title: item.title ?? UNTITLED,
      updatedAt: item.updatedAt,
      pinned: item.pinned,
      archived: item.archived,
      activity: activityOf(item, slotFor(item.chatId)),
    }));
  const words = search ? search.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const running = terminals
    .map((chat): ChatListEntry => ({
      id: chat.id,
      kind: "terminal",
      provider: chat.provider,
      title: terminalChatTitle(chat.provider),
      updatedAt: chat.startedAt,
      pinned: false,
      archived: false,
      activity: "running",
    }))
    .filter((entry) => words.every((w) => entry.title.toLowerCase().includes(w)));
  return [...saved, ...running];
}
