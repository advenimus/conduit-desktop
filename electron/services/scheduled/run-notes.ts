// What the user is told about a scheduled run that did not start on time: it ran late, or it waits
// for a vault to be unlocked. Pure: no Node or DOM imports, so the main process and the renderer share it.

import type { RunWaiting } from './scheduled-view.js';

/** A run that starts more than this after its run time ran late. The timer starts on-time runs within moments. */
export const LATE_AFTER_MS = 2 * 60_000;

export function ranLate(due: number, startedAt: number): boolean {
  return startedAt - due > LATE_AFTER_MS;
}

/** The note a late run shows in its chat. */
export function lateRunLine(due: number): string {
  const when = new Date(due).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `Ran late. This run was due ${when}. Missed run times run once, not once each.`;
}

/** A due run waits for a vault to be unlocked, as opposed to waiting for its last run to finish. */
export function waitsOnUnlock(waiting: RunWaiting | null): waiting is Exclude<RunWaiting, { on: 'previous_run' }> {
  return waiting !== null && waiting.on !== 'previous_run';
}

/** What to tell the user when a scheduled chat's run waits for an unlock: {title, body}. */
export function unlockWaitText(name: string, waiting: Exclude<RunWaiting, { on: 'previous_run' }>): { title: string; body: string } {
  const unlock = waiting.on === 'vaults' ? `Unlock ${waiting.vaults.map((v) => v.name).join(', ')}` : 'Unlock a vault';
  return { title: `${name} waits for an unlock`, body: `Its run is due. ${unlock} in Conduit to start it.` };
}
