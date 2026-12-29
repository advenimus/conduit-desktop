import { connectionErrorText } from "../../lib/errorMessages";
import { sessionStatusText } from "../../lib/sessionStatus";
import type { Session } from "../../stores/sessionStore";
import { StatusDot } from "@conduit/design-system";

type SessionState = Pick<Session, "status" | "error" | "metadata"> & Partial<Pick<Session, "type">>;

/** A command that ran to its end is not a dropped connection, so it has no red mark. */
const hasFinished = (session: SessionState): boolean => session.type === "command" && session.status === "disconnected" && !session.error;

function statusTitle(session: SessionState): string {
  if (session.metadata?.reconnecting) return "Reconnecting...";
  if (hasFinished(session)) return "Finished";
  const text = sessionStatusText(session);
  return session.status === "disconnected" && session.error ? `${text}: ${connectionErrorText(session.error)}` : text;
}

/** A session's state as the shared StatusDot, titled with its status text. */
export default function SessionStatusDot({ session }: { session: SessionState }) {
  return <StatusDot state={hasFinished(session) ? "idle" : session.status} title={statusTitle(session)} />;
}
