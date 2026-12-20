// The wall clock of a test device's main process, moved forward on request. The launcher installs it
// only when the device is launched with CV_CLOCK (the start offset in ms). Only Date moves: timers,
// performance.now, file times, the renderer, the MCP server and the backend keep the real time.

function wholeMs(value) {
  return Number.isInteger(value) && value >= 0;
}

/** Replaces target.Date so Date.now(), new Date() and Date() read the real time plus an offset. */
export function installMovableClock(target, { offsetMs = 0 } = {}) {
  if (!wholeMs(offsetMs)) throw new Error('offsetMs must be a whole number of milliseconds, 0 or more');
  const RealDate = target.Date;
  const realNow = RealDate.now.bind(RealDate);
  let offset = offsetMs;
  const now = () => realNow() + offset;
  RealDate.now = now;
  // A proxy, not a subclass, so dates made before the install or by native code still pass instanceof.
  target.Date = new Proxy(RealDate, {
    construct: (Real, args, newTarget) => Reflect.construct(Real, args.length > 0 ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
  });
  return {
    advance(ms) {
      if (!wholeMs(ms)) throw new Error('advance needs a whole number of milliseconds, 0 or more');
      offset += ms;
      return offset;
    },
    offsetMs: () => offset,
  };
}

/** The launcher's switch: a device launched with CV_CLOCK=<offset ms> gets the movable clock, others keep Date. */
export function clockFromLaunchEnv(target, env) {
  const raw = env.CV_CLOCK;
  if (raw === undefined || raw === '') return null;
  return installMovableClock(target, { offsetMs: Number(raw) });
}
