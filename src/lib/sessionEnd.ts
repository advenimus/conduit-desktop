import type { Session } from "../stores/sessionStore";

/** What a `terminal:status` or `rdp:status` disconnected event says about how the session ended. */
export interface SessionStop {
  error: string | null;
  /** The person, or an administrator, meant the session to end. */
  ended: boolean;
}

/** Whether a session that stopped takes its tab with it, rather than leaving it to show what happened. */
export function closesTab(session: Pick<Session, "type">, stop: SessionStop): boolean {
  return stop.ended || (session.type === "local_shell" && !stop.error);
}
