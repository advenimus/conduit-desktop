import { useChatListStore } from "../stores/chatListStore";
import { useChatStore } from "../stores/chatStore";
import { useShellStore } from "../stores/shellStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { ensurePinnedTabs } from "./openHome";
import { focusSession } from "./focusSession";

/** Opens a chat in the chat tab and brings that tab forward. */
export function showChat(chatId: string): void {
  void useChatStore.getState().openChat(chatId);
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}

/** Starts a new chat in the chat tab and brings that tab forward. */
export function showNewChat(): void {
  void useChatStore.getState().newChat();
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}

/** Shows the chats pane on its Needs you list. */
export function showNeedsYou(): void {
  useShellStore.getState().showChats();
  useChatListStore.getState().setView("needs_you");
}
