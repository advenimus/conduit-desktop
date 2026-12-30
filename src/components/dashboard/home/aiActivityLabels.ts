import type { AiActivityItem, AiActivityOutcome } from "../../../types/dashboard";
import type { StatusTone } from "@conduit/design-system";

export { actionLabel } from "../../agent-activity/activityLabels";

export const OUTCOME_LABELS: Readonly<Record<Exclude<AiActivityOutcome, "success">, { text: string; tone: StatusTone }>> = {
  error: { text: "Failed", tone: "danger" },
  rate_limited: { text: "Rate limited", tone: "warning" },
  access_denied: { text: "Denied", tone: "warning" },
};

export function outcomeLabel(outcome: AiActivityOutcome): { text: string; tone: StatusTone } | null {
  return outcome === "success" ? null : OUTCOME_LABELS[outcome];
}

/** The entry name for entryId, else the session title for sessionId, else null. */
export function activityTarget(
  item: Pick<AiActivityItem, "entryId" | "sessionId">,
  entryNames: ReadonlyMap<string, string>,
  sessionTitles: ReadonlyMap<string, string>,
): string | null {
  if (item.entryId && entryNames.has(item.entryId)) return entryNames.get(item.entryId)!;
  if (item.sessionId && sessionTitles.has(item.sessionId)) return sessionTitles.get(item.sessionId)!;
  return null;
}
