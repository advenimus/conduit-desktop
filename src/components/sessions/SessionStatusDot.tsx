import { connectionErrorText } from "../../lib/errorMessages";
import { sessionStatusText } from "../../lib/sessionStatus";
import type { Session } from "../../stores/sessionStore";
import { StatusDot } from "../ui";

type SessionState = Pick<Session, "status" | "error" | "metadata">;

function statusTitle(session: SessionState): string {
  if (session.metadata?.reconnecting) return "Reconnecting...";
  const text = sessionStatusText(session);
  return session.status === "disconnected" && session.error ? `${text}: ${connectionErrorText(session.error)}` : text;
}

/** A session's state as the shared StatusDot, titled with its status text. */
export default function SessionStatusDot({ session }: { session: SessionState }) {
  return <StatusDot state={session.status} title={statusTitle(session)} />;
}
