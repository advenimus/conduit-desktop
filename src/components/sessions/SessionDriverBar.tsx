import { Button, IconSlot } from "@conduit/design-system";
import { drivingOf, handBackSession, takeOverSession, useOpenSession } from "../../lib/sessionDriving";
import CutText from "./CutText";
import SessionBar from "./SessionBar";
import ManualSessionBar from "./ManualSessionBar";
import { useSessionStore } from "../../stores/sessionStore";
import { moveSessionBackToChat } from "../../lib/showSession";

// One line of words. In a narrow pane the hint is cut, and drops to a second line nobody sees before only its dot is left.
// Then a chat's long name is cut and the machine's name stays. Where both would be cut only who drives is left, then without the drawing.
const DRAWING = "shrink-0 text-ink-muted @max-[13rem]:hidden";
const WORDS = "@container flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden";
const WHO = "flex max-w-full text-ink";
const DRIVER = "min-w-[calc-size(max-content,min(size,30cqw))] shrink-9999";
const DRIVES = "whitespace-pre @max-[8rem]:hidden";
const HINT = "grow basis-20 whitespace-pre text-ink-muted";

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
    <SessionBar data-cv-session-driver={user ? "user" : "agent"}>
      <IconSlot icon={user ? "keyboard" : "eye"} className={DRAWING} />
      {user ? (
        <span className={WORDS}>
          <CutText className="max-w-full text-ink">You have control of {session.name}</CutText>
          <CutText className={HINT}> · the agent waits until you hand it back</CutText>
        </span>
      ) : (
        <span className={WORDS}>
          <span className={WHO}>
            <CutText className={DRIVER}>{driving.agent}</CutText>
            <CutText className={DRIVES}> is driving {session.name}</CutText>
          </span>
          <CutText className={HINT}> · you can watch</CutText>
        </span>
      )}
      {poppedOutOf && (
        <Button
          size="sm"
          variant="ghost"
          icon="message"
          aria-label="Back to chat"
          title="Back to chat"
          data-cv-back-to-chat={sessionId}
          iconWhenNarrow
          className="shrink-0"
          onClick={() => moveSessionBackToChat(sessionId, poppedOutOf)}
        >
          Back to chat
        </Button>
      )}
      {user ? (
        <Button size="sm" onClick={() => void handBackSession(sessionId, session.name)}>Hand back</Button>
      ) : (
        <Button size="sm" variant="primary" icon="keyboard" onClick={() => void takeOverSession(sessionId, session.name)}>Take over</Button>
      )}
    </SessionBar>
  );
}
