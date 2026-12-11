import { AlertTriangleIcon, CircleFilledIcon } from "../../lib/icons";
import { connectionErrorText } from "../../lib/errorMessages";
import { sessionStatusText } from "../../lib/sessionStatus";
import type { Session } from "../../stores/sessionStore";
import { cx } from "../ui";

type SessionState = Pick<Session, "status" | "error" | "metadata">;

function statusTitle(session: SessionState): string {
  if (session.metadata?.reconnecting) return "Reconnecting...";
  const text = sessionStatusText(session);
  return session.status === "disconnected" && session.error ? `${text}: ${connectionErrorText(session.error)}` : text;
}

/** A session's state: a dot while it connects or is connected, a warning triangle once it dropped. */
export default function SessionStatusDot({ session }: { session: SessionState }) {
  const tone =
    session.status === "connected"
      ? "text-(--c-state-connected)"
      : session.status === "connecting"
        ? "text-(--c-state-connecting) animate-pulse motion-reduce:animate-none"
        : "text-(--c-state-error)";
  return (
    <span data-cv-state={session.status} className={cx("flex", tone)} title={statusTitle(session)}>
      {session.status === "disconnected" ? <AlertTriangleIcon size={12} /> : <CircleFilledIcon size={12} />}
    </span>
  );
}
