import type { ChatProvider } from "./chatEvents";
import type { ChatListEntry } from "./chatGroups";
import type { ChatListItem } from "../stores/chatListStore";
import type { TerminalChat } from "../stores/terminalChatStore";

const TERMINAL_TITLES: Record<ChatProvider, string> = { claude: "Claude Code in a terminal", codex: "Codex in a terminal" };
export const UNTITLED = "New chat";

export function terminalChatTitle(provider: ChatProvider): string {
  return TERMINAL_TITLES[provider];
}

/** A waiting question comes first. What this window holds of a chat is newer than the last list: running there wins over the list's word. */
export function activityOf(item: ChatListItem, runningHere: ReadonlyMap<string, boolean>, waiting: ReadonlySet<string>): ChatListEntry["activity"] {
  if (waiting.has(item.chatId)) return "needs_you";
  if (runningHere.get(item.chatId) ?? item.running) return "running";
  return item.paused ? "paused" : "idle";
}

export interface ChatSearchState {
  query: string;
  /** Saved chats that hold every word of the query. */
  matches: readonly string[];
  /** The words around the match, by chat id, for the chats whose title does not hold it. */
  snippets?: Readonly<Record<string, string>>;
}

/** The rows of the chat list: the saved chats and the terminal chats, only those a search found while searching. */
export function chatListEntries(
  items: readonly ChatListItem[],
  /** The chats this window holds, shown or out of sight, and whether each is running. */
  runningHere: ReadonlyMap<string, boolean>,
  terminals: readonly TerminalChat[],
  search: ChatSearchState | null,
  /** The chats whose agent waits on the user. */
  waiting: ReadonlySet<string> = new Set(),
  /** The name of each scheduled chat, by id, so a run can say which one it belongs to. */
  scheduleNames: ReadonlyMap<string, string> = new Map(),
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
      activity: activityOf(item, runningHere, waiting),
      ...(search?.snippets?.[item.chatId] ? { snippet: search.snippets[item.chatId] } : {}),
      ...(item.scheduleId ? { scheduled: true } : {}),
      ...(item.scheduleId && scheduleNames.has(item.scheduleId) ? { scheduleName: scheduleNames.get(item.scheduleId) } : {}),
      ...(item.scheduleId && item.ranLate ? { ranLate: true } : {}),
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
