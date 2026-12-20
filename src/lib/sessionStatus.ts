import type { Session } from "../stores/sessionStore";

/** A session's state in words, for tooltips and lists, so state never rests on a colour alone. */
export function sessionStatusText(session: Pick<Session, "status" | "metadata">): string {
  if (session.status === "connected") return "Connected";
  if (session.status === "disconnected") return "Disconnected";
  return session.metadata?.reconnecting ? "Reconnecting..." : "Connecting...";
}
