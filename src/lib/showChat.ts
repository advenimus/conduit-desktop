import { useChatStore } from "../stores/chatStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { ensurePinnedTabs } from "./openHome";
import { focusSession } from "./focusSession";

/** Opens a chat in the chat tab and brings that tab forward. */
export function showChat(chatId: string): void {
  void useChatStore.getState().openChat(chatId);
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}
