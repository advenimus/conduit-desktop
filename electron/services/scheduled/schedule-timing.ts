// When a scheduled chat runs: every day, week or month at a set time on this computer's clock, or
// every so many hours from when the schedule started. Calendar times follow the wall clock across
// daylight saving changes; hour counts follow real time. Pure: no Node or DOM imports, so the main
// process and the renderer share it.

export type ScheduleTiming =
  | { readonly kind: 'daily'; readonly hour: number; readonly minute: number }
  /** `weekday`: 0 is Sunday, as Date.getDay counts. */
  | { readonly kind: 'weekly'; readonly weekday: number; readonly hour: number; readonly minute: number }
  /** `day` 29 to 31 runs on the last day of a shorter month. */
  | { readonly kind: 'monthly'; readonly day: number; readonly hour: number; readonly minute: number }
  /** Every `every` hours, counted from `from` (ms). */
  | { readonly kind: 'hours'; readonly every: number; readonly from: number };

export const HOURS_EVERY_MAX = 24;
const HOUR_MS = 60 * 60 * 1000;

function wholeIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

const isClockTime = (r: Record<string, unknown>) => wholeIn(r.hour, 0, 23) && wholeIn(r.minute, 0, 59);

/** A timing as the window sends it or the disk keeps it, checked field by field; null when it is not one. */
export function readTiming(raw: unknown): ScheduleTiming | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === 'hours') {
    if (!wholeIn(r.every, 1, HOURS_EVERY_MAX) || !wholeIn(r.from, 0, Number.MAX_SAFE_INTEGER)) return null;
    return { kind: 'hours', every: r.every, from: r.from };
  }
  if (!isClockTime(r)) return null;
  const hour = r.hour as number;
  const minute = r.minute as number;
  if (r.kind === 'daily') return { kind: 'daily', hour, minute };
  if (r.kind === 'weekly') return wholeIn(r.weekday, 0, 6) ? { kind: 'weekly', weekday: r.weekday, hour, minute } : null;
  if (r.kind === 'monthly') return wholeIn(r.day, 1, 31) ? { kind: 'monthly', day: r.day, hour, minute } : null;
  return null;
}

/** Whether two timings run at the same times; an hours timing's start is set when it is saved, so only its period counts. */
export function sameTiming(a: ScheduleTiming, b: ScheduleTiming): boolean {
  if (a.kind === 'hours' && b.kind === 'hours') return a.every === b.every;
  return JSON.stringify(a) === JSON.stringify(b);
}

type CalendarTiming = Exclude<ScheduleTiming, { kind: 'hours' }>;

const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** The run time in the same day, week or month as `time` (by the local calendar). */
function slotNear(timing: CalendarTiming, time: number): number {
  const d = new Date(time);
  const { hour, minute } = timing;
  if (timing.kind === 'daily') return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute).getTime();
  if (timing.kind === 'weekly') {
    const back = (d.getDay() - timing.weekday + 7) % 7;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, hour, minute).getTime();
  }
  const day = Math.min(timing.day, daysIn(d.getFullYear(), d.getMonth()));
  return new Date(d.getFullYear(), d.getMonth(), day, hour, minute).getTime();
}

/** The run time one day, week or month away from `slot`, by the local calendar. */
function stepSlot(timing: CalendarTiming, slot: number, by: 1 | -1): number {
  const d = new Date(slot);
  const { hour, minute } = timing;
  if (timing.kind === 'daily') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + by, hour, minute).getTime();
  if (timing.kind === 'weekly') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * by, hour, minute).getTime();
  const month = new Date(d.getFullYear(), d.getMonth() + by, 1);
  const day = Math.min(timing.day, daysIn(month.getFullYear(), month.getMonth()));
  return new Date(month.getFullYear(), month.getMonth(), day, hour, minute).getTime();
}

/** The last run time at or before `time`; null for an hours schedule that had not started yet. */
function lastAtOrBefore(timing: ScheduleTiming, time: number): number | null {
  if (timing.kind === 'hours') {
    if (time < timing.from) return null;
    const period = timing.every * HOUR_MS;
    return timing.from + Math.floor((time - timing.from) / period) * period;
  }
  const near = slotNear(timing, time);
  return near <= time ? near : stepSlot(timing, near, -1);
}

/** The first run time after `after`. */
export function nextRunAfter(timing: ScheduleTiming, after: number): number {
  const last = lastAtOrBefore(timing, after);
  if (timing.kind === 'hours') return last === null ? timing.from : last + timing.every * HOUR_MS;
  // A wall-clock time the autumn change repeats maps back to the run already passed; step on from there.
  let next = stepSlot(timing, last as number, 1);
  while (next <= after) next = stepSlot(timing, next, 1);
  return next;
}

/** The newest run time after `since` and at or before `now`, or null when none passed: missed runs never pile up. */
export function latestDue(timing: ScheduleTiming, since: number, now: number): number | null {
  const last = lastAtOrBefore(timing, now);
  return last !== null && last > since ? last : null;
}
