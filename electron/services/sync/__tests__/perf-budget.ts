import { expect } from 'vitest';

/** Set by `npm run test:perf`, which runs the timing tests alone, one file at a time. */
export const PERF_RUN = process.env.CONDUIT_PERF === '1';

/**
 * Checks a wall-clock budget only in the perf run: on a busy machine the time measures the load, not
 * the code. Every run still does the work and checks its result.
 */
export function expectWithinBudget(elapsedMs: number, budgetMs: number): void {
  if (PERF_RUN) expect(elapsedMs).toBeLessThan(budgetMs);
}
