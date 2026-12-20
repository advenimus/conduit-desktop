/**
 * One lease call in flight per device. The server serialises acquire, heartbeat, release and
 * abandon of one account under one guard and answers a clash it cannot retry away with 40001,
 * so calls for many open vaults at once (resume from sleep, several unlocks, quit) go out one
 * after another here. Each call's own timeout starts when it is sent, not while it waits.
 */

import type { RpcCaller, RpcResult, SessionRpcName } from './host.js';

const GUARDED: ReadonlySet<SessionRpcName> = new Set<SessionRpcName>([
  'vault_session_acquire',
  'vault_session_heartbeat',
  'vault_session_release',
  'vault_session_abandon',
]);

export function serialLeaseCalls(inner: RpcCaller): RpcCaller {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    call(fn, args, timeoutMs): Promise<RpcResult> {
      if (!GUARDED.has(fn)) return inner.call(fn, args, timeoutMs);
      const run = tail.then(() => inner.call(fn, args, timeoutMs));
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
