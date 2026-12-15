import { Button, IconSlot } from "../ui";
import { drivingOf, handBackSession, takeOverSession, useOpenSession } from "../../lib/sessionDriving";
import ManualSessionBar from "./ManualSessionBar";
import { useSessionStore } from "../../stores/sessionStore";
import { moveSessionBackToChat } from "../../lib/showSession";

/**
 * The one bar over a session's full tab. An agent's session: who is driving it, with Take over or
 * Hand back, and Back to chat once a chat's session was popped out of its chat. A session the user
 * opened to an asset: Start a chat about it.
 */
export default function SessionDriverBar({ sessionId }: { sessionId: string }) {
  const session = useOpenSession(sessionId);
  const driving = drivingOf(session);
  const inChatTab = useSessionStore((s) => s.sessions.some((t) => t.id === sessionId && t.chatId !== undefined));
  if (!session) return null;
  const poppedOutOf = session.openedBy.kind === "chat" && !inChatTab ? session.openedBy.chatId : null;
  if (driving.kind === "user") return <ManualSessionBar sessionId={sessionId} />;
  const user = driving.kind === "taken_over";

  return (
    <div
      data-cv-session-driver={user ? "user" : "agent"}
      className="flex h-8 shrink-0 items-center gap-2 border-b border-divider bg-editor px-3 text-meta"
    >
      <IconSlot icon={user ? "keyboard" : "eye"} className="shrink-0 text-ink-muted" />
      {user ? (
        <span className="min-w-0 flex-1 truncate">
          <span className="text-ink">You have control of {session.name}</span>
          <span className="text-ink-muted"> · the agent waits until you hand it back</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">
          <span className="text-ink">{driving.agent} is driving {session.name}</span>
          <span className="text-ink-muted"> · you can watch</span>
        </span>
      )}
      {poppedOutOf && (
        <Button size="sm" variant="ghost" icon="message" data-cv-back-to-chat={sessionId} onClick={() => moveSessionBackToChat(sessionId, poppedOutOf)}>
          Back to chat
        </Button>
      )}
      {user ? (
        <Button size="sm" onClick={() => void handBackSession(sessionId, session.name)}>Hand back</Button>
      ) : (
        <Button size="sm" variant="primary" icon="keyboard" onClick={() => void takeOverSession(sessionId, session.name)}>Take over</Button>
      )}
    </div>
  );
}
