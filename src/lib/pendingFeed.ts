import { invoke, listenSync } from "./electron";

export interface PendingFeed<T> {
  /** The event main sends when an item starts waiting. */
  asked: string;
  /** The event main sends when an item stops waiting (answered, refused or timed out). */
  resolved: string;
  /** The command that lists the items waiting now. */
  list: string;
  add(item: T): void;
  remove(requestId: string): void;
  logTag: string;
}

/**
 * Follows a queue in the main process: `add` for each item that starts waiting and each waiting when it
 * starts, `remove` for each resolved. An item resolved while the waiting list is on its way is left out
 * of that list, so a stale list never brings it back.
 */
export function followPending<T extends { request_id: string }>(feed: PendingFeed<T>): () => void {
  let stopped = false;
  let resolvedMeanwhile: Set<string> | null = new Set();
  const offAsked = listenSync<T>(feed.asked, ({ payload }) => feed.add(payload));
  const offResolved = listenSync<{ request_id: string }>(feed.resolved, ({ payload }) => {
    resolvedMeanwhile?.add(payload.request_id);
    feed.remove(payload.request_id);
  });
  invoke<T[]>(feed.list)
    .then((pending) => {
      if (stopped || !Array.isArray(pending)) return;
      const resolved = resolvedMeanwhile ?? new Set<string>();
      pending.filter((item) => !resolved.has(item.request_id)).forEach(feed.add);
    })
    .catch((err) => console.warn(`[${feed.logTag}] could not list waiting questions`, err))
    .finally(() => {
      resolvedMeanwhile = null;
    });
  return () => {
    stopped = true;
    offAsked();
    offResolved();
  };
}
