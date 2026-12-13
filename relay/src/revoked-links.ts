export interface RevokedLinks {
  /** Notes that a token issued at `issuedAt` (ms) proved `linkId` of `userId` removed. */
  add(userId: string, linkId: string, issuedAt: number): void;
  /** When the newest token that proved the link removed was issued, if one did lately. */
  cutAt(userId: string, linkId: string): number | undefined;
  /** Forgets links cut more than `keepMs` ago. */
  sweep(): void;
  readonly size: number;
}

/**
 * The links a fresh token proved removed, per user, kept until every token issued before that one
 * has run out (`keepMs`, longer than a token lives), and at most `max` of them, the oldest going
 * first. A token issued no later than the one that proved the removal may have listed the link, so
 * it is not taken for that link. Link ids are never reused.
 */
export function createRevokedLinks(opts: { keepMs: number; max: number; now: () => number }): RevokedLinks {
  const cut = new Map<string, { at: number; issuedAt: number }>();
  const key = (userId: string, linkId: string) => JSON.stringify([userId, linkId]);
  return {
    get size() {
      return cut.size;
    },
    add(userId, linkId, issuedAt) {
      const k = key(userId, linkId);
      const kept = cut.get(k);
      cut.delete(k);
      cut.set(k, { at: opts.now(), issuedAt: Math.max(issuedAt, kept?.issuedAt ?? issuedAt) });
      if (cut.size > opts.max) cut.delete(cut.keys().next().value as string);
    },
    cutAt(userId, linkId) {
      return cut.get(key(userId, linkId))?.issuedAt;
    },
    sweep() {
      const t = opts.now();
      for (const [k, entry] of cut) if (t - entry.at >= opts.keepMs) cut.delete(k);
    },
  };
}
