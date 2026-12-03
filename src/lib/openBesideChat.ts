import { getAllLeaves, useLayoutStore } from "../stores/layoutStore";
import { useSessionStore, type SessionType } from "../stores/sessionStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { focusSession } from "./focusSession";

/**
 * Opens a session in a full tab beside the chat: a session in the chat's own pane moves to a pane
 * of its own on the right, so the chat stays showing. A session with no tab yet gets one.
 */
export function openBesideChat(session: { sessionId: string; name: string; connectionType: string }): void {
  const sessions = useSessionStore.getState();
  if (!sessions.sessions.some((s) => s.id === session.sessionId)) {
    sessions.addSession({ id: session.sessionId, type: session.connectionType as SessionType, title: session.name, status: "connected" });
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
