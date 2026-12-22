import { create } from "zustand";
import type { ChatListEntry } from "../lib/chatGroups";
import { readStorage, writeStorage } from "../lib/uiStorage";
import type { ScheduledChat } from "./scheduledChatsStore";

const STORAGE_KEY_SCHEDULED_OPEN = "conduit:chat-list-scheduled-open";
const STORAGE_KEY_ARCHIVED_OPEN = "conduit:chat-list-archived-open";

/** A dialog the chat list opened. It lives here, not in the list, so it survives the list moving between the Chats pane and the rail. */
export type ChatListDialog =
  | { kind: "rename"; entry: ChatListEntry }
  | { kind: "delete"; entry: ChatListEntry }
  | { kind: "archive"; entry: ChatListEntry }
  | { kind: "schedule"; chat: ScheduledChat | null }
  | { kind: "schedule_delete"; chat: ScheduledChat };

interface ChatListUiState {
  dialog: ChatListDialog | null;
  showScheduled: boolean;
  showArchived: boolean;
  open: (dialog: ChatListDialog) => void;
  close: () => void;
  toggleScheduled: () => void;
  toggleArchived: () => void;
  /** The signed-in account ended: a dialog about one of its chats closes. */
  endAccount: () => void;
}

export const useChatListUiStore = create<ChatListUiState>((set) => ({
  dialog: null,
  showScheduled: readStorage(STORAGE_KEY_SCHEDULED_OPEN) === "true",
  showArchived: readStorage(STORAGE_KEY_ARCHIVED_OPEN) === "true",
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
  toggleScheduled: () => set((s) => ({ showScheduled: !s.showScheduled })),
  toggleArchived: () => set((s) => ({ showArchived: !s.showArchived })),
  endAccount: () => set({ dialog: null }),
}));

useChatListUiStore.subscribe((s, prev) => {
  if (s.showScheduled !== prev.showScheduled) writeStorage(STORAGE_KEY_SCHEDULED_OPEN, String(s.showScheduled));
  if (s.showArchived !== prev.showArchived) writeStorage(STORAGE_KEY_ARCHIVED_OPEN, String(s.showArchived));
});
