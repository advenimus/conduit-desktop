import { type Access, UNAUTHORIZED } from './appwrite.ts';

export interface AccessCache {
  /**
   * The user's plan and links, reused for `ttlMs`. A link id the cached answer does not know asks
   * again, at most once per `missRefreshMs`, so a link paired a moment ago connects at once.
   * Concurrent lookups for one user share one backend call.
   */
  lookup(userId: string, jwt: string, linkId: string): Promise<Access | typeof UNAUTHORIZED>;
  /** Asks the backend now, whatever is cached, and keeps the answer: used when a link was removed. */
  reload(userId: string, jwt: string): Promise<Access | typeof UNAUTHORIZED>;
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
  const entries = new Map<string, { at: number; asked: number; access: Access }>();
  const loading = new Map<string, Promise<Access | typeof UNAUTHORIZED>>();
  /** Each backend call is numbered when it starts, so an answer never replaces one asked for later. */
  let asked = 0;

  const usable = (userId: string, linkId: string): Access | null => {
    const entry = entries.get(userId);
    if (!entry) return null;
    const age = opts.now() - entry.at;
    if (age >= opts.ttlMs) return null;
    return entry.access.links.has(linkId) || age < opts.missRefreshMs ? entry.access : null;
  };

  const ask = (userId: string, jwt: string): Promise<Access | typeof UNAUTHORIZED> => {
    const number = ++asked;
    return opts.load(jwt).then((answer) => {
      const kept = entries.get(userId);
      if (answer !== UNAUTHORIZED && !(kept && kept.asked > number)) entries.set(userId, { at: opts.now(), asked: number, access: answer });
      return answer;
    });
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
        pending = ask(userId, jwt).finally(() => loading.delete(userId));
        loading.set(userId, pending);
      }
      return pending;
    },
    reload(userId, jwt) {
      return ask(userId, jwt);
    },
    sweep() {
      const t = opts.now();
      for (const [userId, entry] of entries) if (t - entry.at >= opts.ttlMs) entries.delete(userId);
    },
  };
}
