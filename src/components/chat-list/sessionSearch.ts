import type { OpenSession } from "../../stores/openSessionsStore";
import { openerLabel } from "../../lib/openSessionLabels";

/** The sessions whose name (as their tab shows it, or as opened) or opener holds the query, any case. */
export function sessionsMatching(
  sessions: readonly OpenSession[],
  query: string,
  tabTitle: (sessionId: string) => string | undefined,
): readonly OpenSession[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return sessions;
  return sessions.filter((s) => {
    const words = [tabTitle(s.sessionId), s.name, s.openedBy.kind === "manual" ? null : openerLabel(s.openedBy)];
    return words.some((w) => w?.toLowerCase().includes(needle));
  });
}
