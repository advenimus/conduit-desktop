export interface RevokedLinks {
  add(userId: string, linkId: string): void;
  has(userId: string, linkId: string): boolean;
  /** Forgets links cut more than `keepMs` ago. */
  sweep(): void;
  readonly size: number;
}

/**
 * The links the backend said were removed, per user, kept for a while. A link socket whose upgrade
 * was decided on an answer from before the removal is closed when it opens, however slow that answer
 * was. Link ids are never reused, so remembering one longer only costs memory.
 */
export function createRevokedLinks(opts: { keepMs: number; now: () => number }): RevokedLinks {
  const cut = new Map<string, number>();
  const key = (userId: string, linkId: string) => JSON.stringify([userId, linkId]);
  return {
    get size() {
      return cut.size;
    },
    add(userId, linkId) {
      cut.set(key(userId, linkId), opts.now());
    },
    has(userId, linkId) {
      return cut.has(key(userId, linkId));
    },
    sweep() {
      const t = opts.now();
      for (const [k, at] of cut) if (t - at >= opts.keepMs) cut.delete(k);
    },
  };
}
