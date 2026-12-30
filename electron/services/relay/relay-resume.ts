/**
 * Tells relay links the computer woke. Timers and the forward-only clock do not run while macOS or
 * Linux sleeps, so a link's spans (the live answer's grace, the next refresh) say nothing about time
 * slept: after a wake a link serves again only once the server says it is live (relay-link.ts).
 *
 * Electron's 'resume' does not come on every platform (Linux with no logind, a macOS dark wake that
 * runs timers), so a sleep is also seen on its own: the wall clock runs on through a sleep and the
 * forward-only clock does not, so when wall time moved much further than forward-only time since the
 * last look, the computer slept. Links look every few seconds and before each frame they serve.
 */

import { monotonicNow } from '../monotonic-clock.js';

/** How often an idle link looks for a sleep. */
export const SLEEP_LOOK_MS = 5_000;
/** Wall time this far ahead of forward-only time since the last look means the computer slept. */
export const SLEPT_MS = 5_000;

export interface SleepWatchDeps {
  wall(): number;
  mono(): number;
  every(ms: number, tick: () => void): () => void;
}

const APP_DEPS: SleepWatchDeps = {
  wall: () => Date.now(),
  mono: monotonicNow,
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    timer.unref?.();
    return () => clearInterval(timer);
  },
};

export interface SystemWakes {
  /** Hears every wake; returns a stop. */
  onResume(listener: () => void): () => void;
  /** The computer woke (Electron's powerMonitor 'resume'). */
  resumed(): void;
  /** Looks now whether the computer slept since the last look, and tells every listener when it did. */
  look(): void;
}

export function systemWakes(deps: SleepWatchDeps = APP_DEPS): SystemWakes {
  const listeners = new Set<() => void>();
  let last = { wall: deps.wall(), mono: deps.mono() };
  let stopTicks: (() => void) | null = null;

  const resumed = (): void => {
    last = { wall: deps.wall(), mono: deps.mono() };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (err) {
        console.error('[relay] a link could not take the wake', { name: err instanceof Error ? err.name : 'Error' });
      }
    }
  };

  const look = (): void => {
    const now = { wall: deps.wall(), mono: deps.mono() };
    const slept = now.wall - last.wall - (now.mono - last.mono) > SLEPT_MS;
    last = now;
    if (slept) resumed();
  };

  return {
    onResume(listener) {
      listeners.add(listener);
      if (stopTicks === null) {
        last = { wall: deps.wall(), mono: deps.mono() };
        stopTicks = deps.every(SLEEP_LOOK_MS, look);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || stopTicks === null) return;
        stopTicks();
        stopTicks = null;
      };
    },
    resumed,
    look,
  };
}

const wakes = systemWakes();

export const onSystemResume = wakes.onResume;
export const systemResumed = wakes.resumed;
export const lookForSleep = wakes.look;
