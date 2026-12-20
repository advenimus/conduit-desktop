/**
 * One Realtime subscription per device, however many personal vaults are open: the first
 * listener opens it, the last one to leave closes it, and each row goes only to the listener of
 * its vault_key (a listener that names no vault hears every row). Statuses go to every
 * listener; one that joins later hears the last status at once.
 */

import { SESSION_LOG_PREFIX, type SyncLogger } from '../sync/host.js';
import type { RealtimeHost, RealtimeHandlers, RealtimeStatus, RealtimeSubscription } from './host.js';

interface Listener {
  readonly handlers: RealtimeHandlers;
  readonly vaultKey: string | null;
}

interface Shared {
  readonly listeners: Set<Listener>;
  sub: RealtimeSubscription | null;
  status: RealtimeStatus | null;
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

function keyOf(value: unknown): string | null {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

export function shareRealtime(inner: RealtimeHost, logger: SyncLogger): RealtimeHost {
  const devices = new Map<string, Shared>();

  const tell = (listeners: Iterable<Listener>, what: string, fn: (l: Listener) => void): void => {
    for (const listener of [...listeners]) {
      try {
        fn(listener);
      } catch (err) {
        logger.error(`${SESSION_LOG_PREFIX} realtime ${what} handler failed`, { name: errorName(err) });
      }
    }
  };

  const openFor = (deviceId: string): Shared => {
    const shared: Shared = { listeners: new Set(), sub: null, status: null };
    shared.sub = inner.subscribeOwnSessionRows(deviceId, {
      onUpdate: (row) => {
        const key = keyOf(row.vault_key);
        tell(shared.listeners, 'row', (l) => {
          if (l.vaultKey === null || l.vaultKey === key) l.handlers.onUpdate(row);
        });
      },
      onStatus: (status) => {
        shared.status = status;
        tell(shared.listeners, 'status', (l) => l.handlers.onStatus(status));
      },
    });
    return shared;
  };

  return {
    subscribeOwnSessionRows(deviceId, handlers, vaultKey): RealtimeSubscription {
      const shared = devices.get(deviceId) ?? openFor(deviceId);
      devices.set(deviceId, shared);
      const listener: Listener = { handlers, vaultKey: vaultKey === undefined ? null : vaultKey.toLowerCase() };
      shared.listeners.add(listener);
      const last = shared.status;
      if (last !== null) tell([listener], 'status', (l) => l.handlers.onStatus(last));
      return {
        unsubscribe() {
          if (!shared.listeners.delete(listener) || shared.listeners.size > 0) return;
          devices.delete(deviceId);
          shared.sub?.unsubscribe();
        },
      };
    },
  };
}
