import { type Access, UNAUTHORIZED } from './appwrite.ts';

export interface AccessCache {
  /**
   * The user's plan and links, reused for `ttlMs`. A link id the cached answer does not know asks
   * again, at most once per `missRefreshMs`, so a link paired a moment ago connects at once.
   * Concurrent lookups for one user share one backend call.
   */
  lookup(userId: string, jwt: string, linkId: string): Promise<Access | typeof UNAUTHORIZED>;
  /** Drops answers older than the ttl. */
  sweep(): void;
  readonly size: number;
}

export function createAccessCache(opts: {
  ttlMs: number;
  missRefreshMs: number;
  now: () => number;
  load: (jwt: string) => Promise<Access | typeof UNAUTHORIZED>;
}): AccessCache {
  const entries = new Map<string, { at: number; access: Access }>();
  const loading = new Map<string, Promise<Access | typeof UNAUTHORIZED>>();

  const usable = (userId: string, linkId: string): Access | null => {
    const entry = entries.get(userId);
    if (!entry) return null;
    const age = opts.now() - entry.at;
    if (age >= opts.ttlMs) return null;
    return entry.access.links.has(linkId) || age < opts.missRefreshMs ? entry.access : null;
  };

  return {
    get size() {
      return entries.size;
    },
    async lookup(userId, jwt, linkId) {
      const cached = usable(userId, linkId);
      if (cached) return cached;
      let pending = loading.get(userId);
      if (!pending) {
        pending = opts
          .load(jwt)
          .then((answer) => {
            if (answer !== UNAUTHORIZED) entries.set(userId, { at: opts.now(), access: answer });
            return answer;
          })
          .finally(() => loading.delete(userId));
        loading.set(userId, pending);
      }
      return pending;
    },
    sweep() {
      const t = opts.now();
      for (const [userId, entry] of entries) if (t - entry.at >= opts.ttlMs) entries.delete(userId);
    },
  };
}
