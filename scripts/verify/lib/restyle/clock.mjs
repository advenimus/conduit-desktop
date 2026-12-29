// The restyle suite's fixed start time: every device's main process and windows believe it is this
// moment when they start, so dates, "Today" groups and next runs read the same on any day. The clock
// then runs at its normal speed; canonical.mjs evens out what a few seconds still change.

/** The devices' time zone, so times of day read the same on every computer. */
export const ZONE = 'America/New_York';
/** Tuesday, March 14, 2028, 10:24 in the morning in ZONE. Ahead of now, because the launcher's clock only moves forward. */
export const START = Date.UTC(2028, 2, 14, 14, 24);

/** How far ahead of the real time a device launched now has to be. */
export function clockOffset(now = Date.now()) {
  if (now >= START) throw new Error('The restyle suite starts its clock at March 14, 2028, which has passed: move START in lib/restyle/clock.mjs and record the reference again');
  return START - now;
}

/** In a page: Date reads the real time plus `offset`. Timers and performance.now stay real. */
export function shiftPageClock(offset) {
  if (globalThis.__cvPageClock !== undefined) return;
  globalThis.__cvPageClock = offset;
  const RealDate = globalThis.Date;
  const realNow = RealDate.now.bind(RealDate);
  const now = () => realNow() + offset;
  RealDate.now = now;
  globalThis.Date = new Proxy(RealDate, {
    construct: (Real, args, newTarget) => Reflect.construct(Real, args.length > 0 ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
  });
}

const MINUTE = 60_000;

/** A time `minutes` before the start, as an ISO string. Half a minute off the edge, so "5m ago" cannot turn into "6m ago" during a run. */
export const minutesAgo = (minutes) => new Date(START - minutes * MINUTE - MINUTE / 2).toISOString();
