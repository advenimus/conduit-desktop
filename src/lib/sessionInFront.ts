import { useSessionStore, type Session } from "../stores/sessionStore";
import { useChatStore } from "../stores/chatStore";
import { useTerminalChatStore } from "../stores/terminalChatStore";
import { chatSessionsOf, shownChatSession, useChatSessionTabsStore } from "../stores/chatSessionTabsStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";

/**
 * The session the user is looking at: the focused pane's open tab or, while that tab is the Chat
 * tab, the open chat's shown sub-tab. Null while the chat itself shows (a terminal chat, a narrow
 * tab on its chat sub-tab, a chat with no sessions).
 */
export function sessionInFront(): Session | null {
  const { activeSessionId, sessions } = useSessionStore.getState();
  if (activeSessionId !== CHAT_SESSION_ID) return sessions.find((s) => s.id === activeSessionId) ?? null;
  if (useTerminalChatStore.getState().openId !== null) return null;
  const chatId = useChatStore.getState().chatId;
  const tabs = useChatSessionTabsStore.getState();
  const own = chatSessionsOf(sessions, chatId);
  const shown = shownChatSession(own, chatId ? tabs.shownByChat[chatId] : null, tabs.wide);
  return own.find((s) => s.id === shown) ?? null;
}
