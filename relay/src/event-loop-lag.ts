export const LAG_RESOLUTION_MS = 20;

// monitorEventLoopDelay records the whole time between its timer's runs, so an idle loop reads one
// resolution, not zero.
export function lagPastResolutionMs(p99Ns: number): number {
  return Math.max(0, Math.round(p99Ns / 1e6 - LAG_RESOLUTION_MS));
}
