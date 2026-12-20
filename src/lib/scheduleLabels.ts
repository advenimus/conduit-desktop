import type { ScheduleTiming } from "../../electron/services/scheduled/schedule-timing";
import type { RunWaiting } from "../../electron/services/scheduled/scheduled-view";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** A clock time in the user's own format, from today's date. */
export function clockTime(hour: number, minute: number): string {
  return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** When a scheduled chat runs, in words. */
export function timingLabel(timing: ScheduleTiming): string {
  if (timing.kind === "hours") return timing.every === 1 ? "Every hour" : `Every ${timing.every} hours`;
  const time = clockTime(timing.hour, timing.minute);
  if (timing.kind === "daily") return `Every day at ${time}`;
  if (timing.kind === "weekly") return `Every ${WEEKDAYS[timing.weekday]} at ${time}`;
  const lastDay = timing.day > 28 ? " (or its last day)" : "";
  return `Day ${timing.day} of each month${lastDay} at ${time}`;
}

/** The start of the day `days` after the one `time` is in, by the local calendar. */
function dayStart(time: number, days: number): number {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** The next run as today, tomorrow or a date; "Paused" when there is none. */
export function nextRunLabel(nextRunAt: number | null, now: number): string {
  if (nextRunAt === null) return "Paused";
  const time = new Date(nextRunAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (nextRunAt < dayStart(now, 1)) return `Next run today at ${time}`;
  if (nextRunAt < dayStart(now, 2)) return `Next run tomorrow at ${time}`;
  return `Next run ${new Date(nextRunAt).toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
}

/** When a run started: today, yesterday or a date, with the time. */
export function runTimeLabel(time: number, now: number): string {
  const clock = new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (time >= dayStart(now, 0)) return `Today at ${clock}`;
  if (time >= dayStart(now, -1)) return `Yesterday at ${clock}`;
  return `${new Date(time).toLocaleDateString([], { month: "short", day: "numeric" })} at ${clock}`;
}

/** What a run whose time passed waits for. */
export function waitingLabel(waiting: RunWaiting): string {
  if (waiting.on === "vaults") return `A run waits for ${waiting.vaults.map((v) => v.name).join(", ")} to open`;
  if (waiting.on === "any_vault") return "A run waits for a vault to open";
  if (waiting.on === "plan") return "Runs on Pro and Team";
  return "A run waits for the last run to finish";
}
