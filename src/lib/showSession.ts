import { invoke } from "./electron";
import { useSessionStore } from "../stores/sessionStore";
import { useChatSessionTabsStore } from "../stores/chatSessionTabsStore";
import { focusSession } from "./focusSession";
import { showChat } from "./showChat";

/** Opens a chat's tab with one of its sessions shown in the sub-tab area. */
export function showChatSession(chatId: string, sessionId: string): void {
  useChatSessionTabsStore.getState().show(chatId, sessionId);
  showChat(chatId);
}

/** Brings a session forward wherever it is: its own tab, or its chat's tab. False when nothing shows it. */
export function showSession(sessionId: string): boolean {
  const chatId = useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.chatId;
  if (chatId) {
    showChatSession(chatId, sessionId);
    return true;
  }
  return focusSession(sessionId);
}

/** Moves a chat's session to a tab of its own and brings that tab forward. */
export function popOutSession(sessionId: string): void {
  useSessionStore.getState().popOutSession(sessionId);
  focusSession(sessionId);
}

/** Ends a session, through its view when the window has one, else in the main process. */
export async function endSession(sessionId: string): Promise<void> {
  const sessions = useSessionStore.getState();
  if (sessions.sessions.some((s) => s.id === sessionId)) await sessions.closeSession(sessionId);
  else await invoke("open_session_close", { sessionId });
}
