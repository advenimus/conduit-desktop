export const RECONNECT_BASE_MS = 500;
export const RECONNECT_CAP_MS = 30_000;

/**
 * Full-jitter backoff: a random wait up to a ceiling that doubles from 0.5 s to 30 s with each
 * failed try. A Retry-After from the relay is waited out first. Spreading the waits is what keeps a
 * relay restart from bringing every link back in the same second.
 */
export function reconnectDelay(attempt: number, random: () => number, retryAfterMs = 0): number {
  const ceiling = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.max(0, retryAfterMs) + Math.round(random() * ceiling);
}
