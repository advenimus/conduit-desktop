/**
 * When each paired phone was last used, as the host tells the server: at most once an hour per
 * link, never per message. The server keeps the same limit.
 */

export const LAST_USED_EVERY_MS = 60 * 60_000;

export interface LastUsedNotes {
  /** The phone on `linkId` opened a session or sent a request. */
  used(linkId: string): void;
  forget(linkId: string): void;
}

/** `now`: a clock that only moves forward (monotonic-clock.ts), since it times only the gap between notes. */
export function createLastUsedNotes(deps: { now(): number; write(linkId: string): Promise<void> }): LastUsedNotes {
  const askedAt = new Map<string, number>();
  return {
    used(linkId) {
      const t = deps.now();
      const last = askedAt.get(linkId);
      if (last !== undefined && t - last < LAST_USED_EVERY_MS) return;
      askedAt.set(linkId, t);
      deps.write(linkId).catch((err: unknown) => {
        console.warn('[remote] could not note when a paired phone was last used', { name: err instanceof Error ? err.name : 'Error' });
      });
    },
    forget(linkId) {
      askedAt.delete(linkId);
    },
  };
}
