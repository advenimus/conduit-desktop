import { getAllLeaves, useLayoutStore } from "../stores/layoutStore";
import { useSessionStore, type SessionType } from "../stores/sessionStore";
import type { OpenSession } from "../stores/openSessionsStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { focusSession } from "./focusSession";
import { showSession } from "./showSession";

/**
 * Opens a session beside the chat. A chat's own session shows in that chat's tab, as its sub-tab. Any
 * other session in the chat's pane moves to a pane of its own on the right, so the chat stays showing.
 * A session with no tab yet gets one.
 */
export function openBesideChat(session: Pick<OpenSession, "sessionId" | "name" | "connectionType" | "openedBy">): void {
  const sessions = useSessionStore.getState();
  const chatId = session.openedBy.kind === "chat" ? session.openedBy.chatId : undefined;
  if (!sessions.sessions.some((s) => s.id === session.sessionId)) {
    sessions.addSession(
      { id: session.sessionId, type: session.connectionType as SessionType, title: session.name, status: "connected", ...(chatId ? { chatId } : {}) },
      { activate: !chatId },
    );
  }
  if (useSessionStore.getState().sessions.find((s) => s.id === session.sessionId)?.chatId) {
    showSession(session.sessionId);
    return;
  }

  const layout = useLayoutStore.getState();
  const leaves = getAllLeaves(layout.root);
  const chatPane = leaves.find((leaf) => leaf.sessionIds.includes(CHAT_SESSION_ID));
  if (chatPane?.sessionIds.includes(session.sessionId)) {
    layout.setActiveSessionInPane(chatPane.id, CHAT_SESSION_ID);
    layout.splitPane(chatPane.id, "horizontal", session.sessionId);
    return;
  }
  focusSession(session.sessionId);
}
