export const RECONNECT_BASE_MS = 500;
export const RECONNECT_CAP_MS = 30_000;
/** A link that stayed open this long counts as working: the next drop backs off from the start again. */
export const STABLE_OPEN_MS = 60_000;

/** Relay tokens one link may mint: a burst, then one per refill, so no relay can make it ask the server faster. */
export const TOKEN_BUDGET = { burst: 4, refillMs: 30_000 } as const;
/** Bounds on when a refresh goes out: never sooner than the relay checks one, never later than a token's life less the lead. */
export const REFRESH_FLOOR_MS = 10_000;
export const REFRESH_CEILING_MS = 3 * 60_000;
/**
 * How long a link keeps serving after the server last said it is live, while the server gives no
 * answer: one relay token's life (`RELAY_TOKEN_SECONDS` on the server). An honest relay drops a link
 * whose token ran out by then anyway, so this gives up nothing a working relay allows, and a relay
 * that keeps forwarding cannot stretch it. It counts on the forward-only clock and the computer's
 * clock both, whichever is further on, so a sleep does not stretch it either. Refreshes go out at most every 3 minutes, and a failed one
 * is tried again from 10 s (within the token budget), so a short outage never ends a link.
 */
export const LIVE_ANSWER_GRACE_MS = 5 * 60_000;

/**
 * Full-jitter backoff: a random wait up to a ceiling that doubles from 0.5 s to 30 s with each
 * failed try. A Retry-After from the relay is waited out first. Spreading the waits is what keeps a
 * relay restart from bringing every link back in the same second.
 */
export function reconnectDelay(attempt: number, random: () => number, retryAfterMs = 0): number {
  const ceiling = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.max(0, retryAfterMs) + Math.round(random() * ceiling);
}

/** When to send the next refresh, from a delay the relay suggested: within the floor and ceiling, the ceiling when it named none. */
export function refreshDelay(suggestedMs: number): number {
  if (!Number.isFinite(suggestedMs)) return REFRESH_CEILING_MS;
  return Math.min(REFRESH_CEILING_MS, Math.max(REFRESH_FLOOR_MS, suggestedMs));
}

export interface TokenBudget {
  /** Ms until a token may be minted; 0 when one may be now. */
  waitMs(): number;
  /** Spends one. */
  take(): void;
}

export function tokenBudget(now: () => number, burst: number = TOKEN_BUDGET.burst, refillMs: number = TOKEN_BUDGET.refillMs): TokenBudget {
  let tokens = burst;
  let last = now();
  const refill = () => {
    const t = now();
    const earned = Math.floor((t - last) / refillMs);
    tokens = Math.min(burst, tokens + earned);
    last = tokens === burst ? t : last + earned * refillMs;
  };
  return {
    waitMs() {
      refill();
      return tokens >= 1 ? 0 : last + refillMs - now();
    },
    take() {
      refill();
      tokens -= 1;
    },
  };
}
