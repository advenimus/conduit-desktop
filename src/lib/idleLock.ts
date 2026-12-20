interface IdleLockOption {
  readonly minutes: number;
  readonly label: string;
}

export const IDLE_LOCK_OPTIONS: readonly IdleLockOption[] = [
  { minutes: 0, label: "Off" },
  { minutes: 5, label: "After 5 minutes" },
  { minutes: 15, label: "After 15 minutes" },
  { minutes: 30, label: "After 30 minutes" },
  { minutes: 60, label: "After 1 hour" },
];

/** What the main process honors: any positive whole number of minutes; anything else is Off. */
export function normalizeIdleMinutes(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

/** The menu, plus "Custom (N min)" in order for a stored value it does not list, so it shows and saves as is. */
export function idleLockOptions(minutes: number): readonly IdleLockOption[] {
  if (IDLE_LOCK_OPTIONS.some((o) => o.minutes === minutes)) return IDLE_LOCK_OPTIONS;
  return [...IDLE_LOCK_OPTIONS, { minutes, label: `Custom (${minutes} min)` }].sort((a, b) => a.minutes - b.minutes);
}
