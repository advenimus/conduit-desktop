import type { ChatListItem } from "../stores/chatListStore";
import { activityOf } from "./chatListEntries";

/** How a run of a scheduled chat stands: waiting on the user, working, stopped part way, ended in an error, or done. */
export type RunResult = "needs_you" | "running" | "paused" | "failed" | "done";

export interface ScheduledRun {
  chatId: string;
  /** When the run's chat was made, which is when the run started. */
  startedAt: number;
  result: RunResult;
  ranLate: boolean;
}

const RESULT_LABELS: Record<RunResult, string> = {
  needs_you: "Needs you",
  running: "Working",
  paused: "Paused",
  failed: "Failed",
  done: "Done",
};

export const runResultLabel = (result: RunResult): string => RESULT_LABELS[result];

function resultOf(item: ChatListItem, runningHere: ReadonlyMap<string, boolean>, waiting: ReadonlySet<string>): RunResult {
  const activity = activityOf(item, runningHere, waiting);
  if (activity !== "idle") return activity;
  return item.failed ? "failed" : "done";
}

/** The runs of one scheduled chat, newest first, archived ones too: they are its history. */
export function scheduledRuns(
  items: readonly ChatListItem[],
  scheduleId: string,
  runningHere: ReadonlyMap<string, boolean>,
  waiting: ReadonlySet<string>,
): ScheduledRun[] {
  return items
    .filter((item) => item.scheduleId === scheduleId)
    .map((item) => ({ chatId: item.chatId, startedAt: item.createdAt, result: resultOf(item, runningHere, waiting), ranLate: item.ranLate === true }))
    .sort((a, b) => b.startedAt - a.startedAt);
}
