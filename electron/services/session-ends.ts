/**
 * How a session manager reports that one of its sessions ended, whatever ended it: its user, an
 * agent, or the far side (the remote exits, the connection drops, the page closes itself). The
 * session record follows these reports, so a session that is gone leaves it.
 */

export type SessionEndedListener = (sessionId: string) => void;

export interface EndsSessions {
  onSessionEnded(listener: SessionEndedListener): void;
}

/** The session record forgets each session its manager reports ended. */
export function followSessionEnds(record: { delete(sessionId: string): unknown }, managers: readonly EndsSessions[]): void {
  for (const manager of managers) manager.onSessionEnded((sessionId) => record.delete(sessionId));
}

export class SessionEnds {
  private readonly listeners: SessionEndedListener[] = [];
  private readonly reported = new WeakSet<object>();

  on(listener: SessionEndedListener): void {
    this.listeners.push(listener);
  }

  /**
   * Reports that `session`, held under `sessionId`, ended. The same session is reported once; the
   * caller reports only the session it still holds under that id, since some ids are reused.
   */
  report(sessionId: string, session: object): void {
    if (this.reported.has(session)) return;
    this.reported.add(session);
    for (const listener of this.listeners) listener(sessionId);
  }
}
