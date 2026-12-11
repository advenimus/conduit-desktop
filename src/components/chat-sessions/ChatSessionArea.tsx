import { useSessionStore } from "../../stores/sessionStore";
import SessionView from "../layout/SessionView";

interface ChatSessionAreaProps {
  /** The chat the tab shows; its shown session is the only one drawn. */
  chatId: string | null;
  shown: string | null;
  /** The Chat tab is in front and the session area is on screen, so the shown session may go live. */
  visible: boolean;
}

/**
 * Every chat's sessions stay mounted here, like a pane's tabs, so a terminal keeps its screen and a page
 * its place while another chat shows. Only the open chat's shown session is drawn, and only it may put a
 * native view on screen.
 */
export default function ChatSessionArea({ chatId, shown, visible }: ChatSessionAreaProps) {
  const sessions = useSessionStore((s) => s.sessions);
  return (
    <div data-cv-chat-session-area="" className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {sessions.map((session) => {
        if (!session.chatId) return null;
        const isShown = session.chatId === chatId && session.id === shown;
        return (
          <div key={session.id} data-cv-chat-session={session.id} className="h-full w-full" style={{ display: isShown ? "flex" : "none" }}>
            <SessionView session={session} isPaneActive={isShown} isActive={isShown && visible} />
          </div>
        );
      })}
    </div>
  );
}
