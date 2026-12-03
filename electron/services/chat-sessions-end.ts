/**
 * What archiving or deleting a chat does to the sessions it owns: they close, or the user keeps
 * them open as manual sessions. A session the user took over stays open as a manual session.
 */

import { MANUAL, owningChat, type SessionOpener, type SessionRecord } from './session-record.js';

export interface EndedChatRecords {
  values(): Iterable<SessionRecord>;
  reassign(sessionId: string, openedBy: SessionOpener): void;
}

/** Makes the chat's kept sessions manual and returns the ids of those to close. */
export function endChatSessions(
  records: EndedChatRecords,
  drivers: { isTakenOver(sessionId: string): boolean },
  chatId: string,
  close: boolean,
): string[] {
  const owned = [...records.values()].filter((r) => owningChat(r)?.id === chatId);
  const toClose = close ? owned.filter((r) => !drivers.isTakenOver(r.session_id)) : [];
  for (const record of owned) {
    if (!toClose.includes(record)) records.reassign(record.session_id, MANUAL);
  }
  return toClose.map((r) => r.session_id);
}
