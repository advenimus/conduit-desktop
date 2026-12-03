export interface TokenBucket {
  /** Takes one token if there is one. */
  take(): boolean;
}

/** Up to `burst` tokens, refilled one per `refillMs`. */
export function tokenBucket(burst: number, refillMs: number, now: () => number): TokenBucket {
  let tokens = burst;
  let last = now();
  return {
    take() {
      const t = now();
      const earned = Math.floor((t - last) / refillMs);
      if (earned > 0) {
        tokens = Math.min(burst, tokens + earned);
        last += earned * refillMs;
      }
      if (tokens === burst) last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}
