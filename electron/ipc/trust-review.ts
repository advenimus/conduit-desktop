/**
 * When the app checks whether trust has ended by itself: once at start, every hour, as soon as the
 * computer wakes, and when the signed-in account changes. The checks read the wall clock, so time
 * the computer slept counts toward the 30 days even though no timer ran during it.
 */

export const TRUST_REVIEW_EVERY_MS = 60 * 60 * 1000;

export interface TrustReviewDeps {
  /** Ends every record whose trust has ended (vault-trust.ts reviewTrustNow). */
  review(): void;
  /** Subscribes to the computer waking; returns the unsubscribe function. */
  onResume(cb: () => void): () => void;
  onAccountChange(cb: () => void): () => void;
}

/** Starts the checks; returns the stop function. */
export function startTrustReview(deps: TrustReviewDeps): () => void {
  const check = (): void => {
    try {
      deps.review();
    } catch (err) {
      console.error('[trust] trust review failed', { name: err instanceof Error ? err.name : 'Error' });
    }
  };
  check();
  const timer = setInterval(check, TRUST_REVIEW_EVERY_MS);
  timer.unref?.();
  const stops = [deps.onResume(check), deps.onAccountChange(check)];
  return () => {
    clearInterval(timer);
    for (const s of stops) s();
  };
}
