import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import { CHAT_LIST_CHANGED_EVENT } from "../../electron/services/chats/chat-list-event";
import type { ChatProvider } from "../lib/chatEvents";
import { keepSameItems } from "./keepSame";

/** One saved chat as chat_list answers it. */
export interface ChatListItem {
  chatId: string;
  provider: ChatProvider;
  /** The user's name for it, else the name made from its first message, else that message; null before the first message. */
  title: string | null;
  /** The title is the name a small model made from the first message. */
  autoTitled?: boolean;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  archived: boolean;
  /** Still open in this app. */
  live: boolean;
  /** A reply is in flight. */
  running: boolean;
  /** Conduit closed while it was working; it waits for Continue. */
  paused: boolean;
  /** Its last reply ended in an error. */
  failed?: boolean;
  /** The scheduled chat this chat is a run of; absent or null for a chat the user started. */
  scheduleId?: string | null;
  /** A run of a scheduled chat that started well after its run time. */
  ranLate?: boolean;
}

interface ChatListAnswer {
  chats: ChatListItem[];
}

/**
 * The signed-in account's saved chats as the chat list shows them, and the chats a search found. The
 * main process holds the chats; this keeps the last list it gave.
 */
/** The chat list shows every chat, or only the questions waiting on the user. */
export type ChatListView = "all" | "needs_you";

interface ChatListState {
  items: readonly ChatListItem[];
  view: ChatListView;
  setView: (view: ChatListView) => void;
  /** The query searched last; "" when not searching. */
  query: string;
  /** The ids of the saved chats that hold every word of the query; null while not searching. */
  matches: string[] | null;
  /** For a match whose title does not hold the query, the words around it, by chat id. */
  snippets: Record<string, string>;
  refresh: () => Promise<void>;
  search: (query: string) => Promise<void>;
  /**
   * Pins or unpins, archives or unarchives, or renames ("" goes back to the first message).
   * `closeSessions` says whether archiving closes the chat's sessions or keeps them as manual sessions.
   */
  mark: (chatId: string, change: { pinned?: boolean; archived?: boolean; name?: string; closeSessions?: boolean }) => Promise<void>;
  remove: (chatId: string, closeSessions?: boolean) => Promise<void>;
  /** The signed-in account ended: its chats and its search go, and a list or search still on its way is dropped. */
  endAccount: () => void;
}

let refreshes = 0;
let searches = 0;

export const useChatListStore = create<ChatListState>((set, get) => ({
  items: [],
  view: "all",
  setView: (view) => set({ view }),
  query: "",
  matches: null,
  snippets: {},

  refresh: async () => {
    const asked = ++refreshes;
    try {
      const answer = await invoke<ChatListAnswer | null>("chat_list");
      if (asked !== refreshes || !Array.isArray(answer?.chats)) return;
      const { chats } = answer;
      set((s) => {
        const items = keepSameItems(s.items, chats, (chat) => chat.chatId);
        return items === s.items ? s : { items };
      });
    } catch (err) {
      console.warn("[chat list] could not list the chats", err);
      return;
    }
    if (get().query !== "") await get().search(get().query);
  },

  search: async (query) => {
    const asked = ++searches;
    if (query.trim() === "") {
      set({ query: "", matches: null, snippets: {} });
      return;
    }
    set({ query });
    try {
      const { chatIds, snippets } = await invoke<{ chatIds: string[]; snippets?: Record<string, string> }>("chat_search", { query });
      if (asked === searches) set({ matches: chatIds, snippets: snippets ?? {} });
    } catch (err) {
      console.warn("[chat list] could not search the chats", err);
    }
  },

  mark: async (chatId, change) => {
    await invoke("chat_mark", { chatId, ...change });
    await get().refresh();
  },

  remove: async (chatId, closeSessions) => {
    await invoke("chat_delete", closeSessions === undefined ? { chatId } : { chatId, closeSessions });
    await get().refresh();
  },

  endAccount: () => {
    refreshes += 1;
    searches += 1;
    set({ items: [], query: "", matches: null, snippets: {} });
  },
}));

/**
 * A chat's one name, as the list holds it now (the user's own, else the made one, else its first
 * message), for every place that names a chat by its id outside its row: a question's asker, the
 * opener of a session, a lock warning. `fallback` stands while the list does not hold the chat.
 */
export function chatTitleOf(chatId: string, fallback: string): string {
  return useChatListStore.getState().items.find((c) => c.chatId === chatId)?.title ?? fallback;
}

/** Re-renders a component that names chats by `chatTitleOf` when the list's titles change. */
export function useChatTitles(): void {
  useChatListStore((s) => s.items);
}

/** Lists the chats again when the main process says the list changed outside the window (a paired phone marked a chat). */
export function listenForChatListChanges(): UnlistenFn {
  return listenSync<void>(CHAT_LIST_CHANGED_EVENT, () => void useChatListStore.getState().refresh());
}
