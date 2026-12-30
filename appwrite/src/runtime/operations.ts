import type { Store } from '../api/store.ts';
import { tableSpec } from '../schema/tables.ts';

type Alert = (event: Record<string, string | number>) => void;

/** A daily reminder for a human reviewer. Never include an account ID, address or request body. */
export async function checkDeletionQueue(store: Pick<Store, 'list'>, now: number, warn: Alert): Promise<number> {
  try {
    const pending = await store.list(tableSpec('account_deletion_requests'), []);
    let oldestDays = 0;
    let dueSoon = 0;
    for (const request of pending) {
      const days = Math.floor((now - Date.parse(String(request.created_at))) / 86_400_000);
      if (!Number.isFinite(days)) throw new Error('Invalid queue timestamp');
      oldestDays = Math.max(oldestDays, days);
      if (days >= 23) dueSoon++;
    }
    if (pending.length) warn({ event: 'deletion-queue', pending: pending.length, oldestDays, dueSoon });
    return pending.length;
  } catch {
    warn({ event: 'deletion-queue-check-failed' });
    return -1;
  }
}

export function reportPushFailure(configured: boolean, warn: Alert): void {
  warn({ event: configured ? 'push-delivery-failed' : 'push-not-configured' });
}
