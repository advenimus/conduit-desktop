import { invoke } from "./electron";
import { useSessionStore, type SessionType } from "../stores/sessionStore";
import { useOpenSessionsStore } from "../stores/openSessionsStore";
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

/** Brings the session forward wherever it lives: its own tab, or its chat's. One without a tab gets one; no pane is ever split. */
export function showOpenSession(session: {
  readonly sessionId: string;
  readonly name: string;
  readonly kind: SessionType;
  readonly entryId: string | null;
  readonly vaultId: string | null;
  readonly chatId: string | null;
}): void {
  const { sessions, addSession } = useSessionStore.getState();
  if (!sessions.some((s) => s.id === session.sessionId)) {
    addSession(
      {
        id: session.sessionId,
        type: session.kind,
        title: session.name,
        status: "connected",
        vaultId: session.vaultId,
        ...(session.entryId ? { entryId: session.entryId } : {}),
        ...(session.chatId ? { chatId: session.chatId } : {}),
      },
      { activate: !session.chatId },
    );
  }
  showSession(session.sessionId);
}

/** Moves a chat's session to a tab of its own and brings that tab forward. */
export function popOutSession(sessionId: string): void {
  useSessionStore.getState().popOutSession(sessionId);
  focusSession(sessionId);
}

/** The chat a popped-out session belongs to, so it can go back to that chat's tab; null for any other. */
export function chatToMoveBackTo(sessionId: string): string | null {
  const view = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
  if (!view || view.chatId) return null;
  const openedBy = useOpenSessionsStore.getState().sessions.find((s) => s.sessionId === sessionId)?.openedBy;
  return openedBy?.kind === "chat" ? openedBy.chatId : null;
}

/** Puts a popped-out session back into its chat's tab and shows it there. */
export function moveSessionBackToChat(sessionId: string, chatId: string): void {
  useSessionStore.getState().moveSessionToChat(sessionId, chatId);
  showChatSession(chatId, sessionId);
}

/** Ends a session, through its view when the window has one, else in the main process. */
export async function endSession(sessionId: string): Promise<void> {
  const sessions = useSessionStore.getState();
  if (sessions.sessions.some((s) => s.id === sessionId)) await sessions.closeSession(sessionId);
  else await invoke("open_session_close", { sessionId });
}
