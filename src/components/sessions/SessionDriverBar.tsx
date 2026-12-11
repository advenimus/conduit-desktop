import { Button, IconSlot, cx } from "../ui";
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
      className={cx(
        "flex min-h-8 shrink-0 items-center gap-2 border-b px-3 py-1 text-label",
        user ? "border-warning-border bg-warning-bg text-ink" : "border-divider bg-well text-ink-secondary",
      )}
    >
      <IconSlot icon={user ? "keyboard" : "robot"} size={16} className={user ? "text-warning" : "text-ink-muted"} />
      {user ? (
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold">You have control of {session.name}.</b>{" "}
          The agent waits on this session until you hand it back.
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold text-ink">{driving.agent} is driving {session.name}.</b>{" "}
          <span className="text-ink-muted">You can watch. Your keys and clicks do nothing until you take over.</span>
        </span>
      )}
      {poppedOutOf && (
        <Button size="sm" variant="ghost" icon="message" data-cv-back-to-chat={sessionId} onClick={() => moveSessionBackToChat(sessionId, poppedOutOf)}>
          Back to chat
        </Button>
      )}
      {user ? (
        <Button size="sm" icon="robot" onClick={() => void handBackSession(sessionId, session.name)}>Hand back</Button>
      ) : (
        <Button size="sm" variant="primary" icon="keyboard" onClick={() => void takeOverSession(sessionId, session.name)}>Take over</Button>
      )}
    </div>
  );
}
