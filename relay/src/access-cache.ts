import { type Access, UNAUTHORIZED } from './appwrite.ts';
import { BusyError } from './call-limiter.ts';
import { keyedBuckets } from './token-bucket.ts';

type Answer = Access | typeof UNAUTHORIZED;

export interface AccessCache {
  /**
   * The user's plan and links, reused for `ttlMs` while they know `linkId`. A link id they do not
   * know is only ever refused on an answer asked after this lookup began, since a link may have been
   * paired a moment ago. Asking afresh for unknown links takes from a per-user budget of `missBurst`,
   * refilled one per `missRefreshMs`; past it the lookup throws BusyError. Lookups of one user waiting
   * together share one backend call.
   */
  lookup(userId: string, jwt: string, linkId: string): Promise<Answer>;
  /** Asks the backend now, whatever is cached, and keeps the answer: used when a link was removed. */
  reload(userId: string, jwt: string): Promise<Answer>;
  /** Drops answers older than the ttl. */
  sweep(): void;
  readonly size: number;
}

interface Asked {
  /** Each backend call is numbered when it starts, so an answer never replaces one asked for later. */
  number: number;
  answer: Promise<Answer>;
}

export function createAccessCache(opts: {
  ttlMs: number;
  missRefreshMs: number;
  missBurst: number;
  now: () => number;
  load: (jwt: string) => Promise<Answer>;
}): AccessCache {
  const entries = new Map<string, { at: number; number: number; access: Access }>();
  const loading = new Map<string, Asked>();
  const missBudget = keyedBuckets(opts.missBurst, opts.missRefreshMs, opts.now);
  let asked = 0;

  const kept = (userId: string) => {
    const entry = entries.get(userId);
    return entry && opts.now() - entry.at < opts.ttlMs ? entry : null;
  };

  const ask = (userId: string, jwt: string): Asked => {
    const number = ++asked;
    const answer = opts.load(jwt).then((got) => {
      const older = entries.get(userId);
      if (got !== UNAUTHORIZED && !(older && older.number > number)) entries.set(userId, { at: opts.now(), number, access: got });
      return got;
    });
    return { number, answer };
  };

  /** A call for this user begun after call number `after`: the one in flight if it is, else a new one. */
  const askShared = (userId: string, jwt: string, after: number): Asked => {
    const pending = loading.get(userId);
    if (pending && pending.number > after) return pending;
    const call = ask(userId, jwt);
    const shared: Asked = {
      number: call.number,
      answer: call.answer.finally(() => {
        if (loading.get(userId) === shared) loading.delete(userId);
      }),
    };
    loading.set(userId, shared);
    return shared;
  };

  return {
    get size() {
      return entries.size;
    },
    async lookup(userId, jwt, linkId) {
      const began = asked;
      const entry = kept(userId);
      const call = entry ? null : askShared(userId, jwt, -1);
      const access = entry ? entry.access : await call!.answer;
      if (access === UNAUTHORIZED || access.links.has(linkId) || (call !== null && call.number > began)) return access;
      const pending = loading.get(userId);
      if (!(pending && pending.number > began) && opts.missRefreshMs > 0 && !missBudget.take(userId)) throw new BusyError();
      return askShared(userId, jwt, began).answer;
    },
    reload(userId, jwt) {
      return ask(userId, jwt).answer;
    },
    sweep() {
      const t = opts.now();
      for (const [userId, entry] of entries) if (t - entry.at >= opts.ttlMs) entries.delete(userId);
      missBudget.sweep();
    },
  };
}
