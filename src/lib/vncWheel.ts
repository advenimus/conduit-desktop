/**
 * Wheel movement as VNC wheel notches. VNC has no scroll distance, only button presses, so small
 * trackpad movements add up until they make a whole step, as the old in-window viewer did.
 */

const WHEEL_STEP = 50;
const WHEEL_LINE_HEIGHT = 19;

export interface WheelTotals {
  x: number;
  y: number;
}

export interface WheelNotch {
  /** VNC direction: positive scrolls up (or left). */
  delta: 1 | -1;
  vertical: boolean;
}

/** Adds one wheel event to the running totals; returns the notches it completes and the new totals. */
export function wheelNotches(
  totals: WheelTotals,
  event: { deltaX: number; deltaY: number; deltaMode: number },
): { notches: WheelNotch[]; totals: WheelTotals } {
  const scale = event.deltaMode !== 0 ? WHEEL_LINE_HEIGHT : 1;
  let x = totals.x + event.deltaX * scale;
  let y = totals.y + event.deltaY * scale;
  const notches: WheelNotch[] = [];
  if (Math.abs(x) >= WHEEL_STEP) {
    notches.push({ delta: x < 0 ? 1 : -1, vertical: false });
    x = 0;
  }
  if (Math.abs(y) >= WHEEL_STEP) {
    notches.push({ delta: y < 0 ? 1 : -1, vertical: true });
    y = 0;
  }
  return { notches, totals: { x, y } };
}
