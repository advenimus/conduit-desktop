/**
 * Milliseconds on a clock that only moves forward, for spans, budgets and deadlines kept on this
 * computer: a change of the computer's clock must not stretch or stall them. Compare it only with
 * itself; a timestamp from a server or another device is compared with `Date.now()`.
 */
export const monotonicNow = (): number => performance.now();
