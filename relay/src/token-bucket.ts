export interface TokenBucket {
  /** Takes one token if there is one. */
  take(): boolean;
}

export interface KeyedBuckets {
  /** Takes one token from `key`'s bucket if there is one. */
  take(key: string): boolean;
  /** Forgets buckets unused long enough to have filled up again. */
  sweep(): void;
  readonly size: number;
}

/** One bucket per key, each like tokenBucket. */
export function keyedBuckets(burst: number, refillMs: number, now: () => number, maxKeys = Infinity): KeyedBuckets {
  const buckets = new Map<string, { bucket: TokenBucket; usedAt: number }>();
  const fullAfterMs = burst * refillMs;
  return {
    get size() {
      return buckets.size;
    },
    take(key) {
      let entry = buckets.get(key);
      if (!entry) {
        if (buckets.size >= maxKeys) return false;
        entry = { bucket: tokenBucket(burst, refillMs, now), usedAt: now() };
        buckets.set(key, entry);
      }
      entry.usedAt = now();
      return entry.bucket.take();
    },
    sweep() {
      const t = now();
      for (const [key, entry] of buckets) if (t - entry.usedAt >= fullAfterMs) buckets.delete(key);
    },
  };
}

/** Up to `burst` tokens, refilled one per `refillMs`. */
export function tokenBucket(burst: number, refillMs: number, now: () => number): TokenBucket {
  let tokens = burst;
  let last = now();
  return {
    take() {
      const t = now();
      const earned = Math.floor((t - last) / refillMs);
      tokens = Math.min(burst, tokens + earned);
      last += earned * refillMs;
      if (tokens === burst) last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}
