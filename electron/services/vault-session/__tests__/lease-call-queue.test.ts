// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { RpcCaller, RpcResult, SessionRpcName } from '../host.js';
import { serialLeaseCalls } from '../lease-call-queue.js';

interface Pending {
  readonly fn: SessionRpcName;
  readonly vault: unknown;
  readonly timeoutMs: number;
  answer(result: RpcResult): void;
  fail(err: Error): void;
}

/** Calls stay open until the test answers them; records how many were in flight at once. */
function fakeRpc() {
  const pending: Pending[] = [];
  let inFlight = 0;
  let most = 0;
  const rpc: RpcCaller = {
    call(fn, args, timeoutMs) {
      inFlight += 1;
      most = Math.max(most, inFlight);
      return new Promise<RpcResult>((resolve, reject) => {
        const done = () => {
          inFlight -= 1;
          pending.splice(pending.indexOf(entry), 1);
        };
        const entry: Pending = {
          fn,
          vault: args.p_vault_key,
          timeoutMs,
          answer: (r) => {
            done();
            resolve(r);
          },
          fail: (e) => {
            done();
            reject(e);
          },
        };
        pending.push(entry);
      });
    },
  };
  return { rpc, pending, most: () => most };
}

const ok: RpcResult = { ok: true, data: { status: 'ok' } };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('serialLeaseCalls', () => {
  it('sends the lease calls of several vaults one at a time, in the order they were made', async () => {
    const f = fakeRpc();
    const rpc = serialLeaseCalls(f.rpc);
    const calls = (['A', 'B', 'C'] as const).map((v) => rpc.call('vault_session_heartbeat', { p_vault_key: v }, 10_000));
    await flush();
    expect(f.pending.map((p) => p.vault)).toEqual(['A']);
    f.pending[0].answer(ok);
    await flush();
    expect(f.pending.map((p) => p.vault)).toEqual(['B']);
    f.pending[0].answer(ok);
    await flush();
    f.pending[0].answer(ok);
    await expect(Promise.all(calls)).resolves.toEqual([ok, ok, ok]);
    expect(f.most()).toBe(1);
  });

  it('queues acquire, release and abandon with heartbeats: they all take the account guard', async () => {
    const f = fakeRpc();
    const rpc = serialLeaseCalls(f.rpc);
    void rpc.call('vault_session_acquire', { p_vault_key: 'A' }, 10_000);
    void rpc.call('vault_session_release', { p_vault_key: 'B' }, 2_000);
    void rpc.call('vault_session_abandon', { p_vault_key: 'C' }, 10_000);
    await flush();
    expect(f.pending.map((p) => p.fn)).toEqual(['vault_session_acquire']);
    f.pending[0].answer(ok);
    await flush();
    expect(f.pending.map((p) => [p.fn, p.timeoutMs])).toEqual([['vault_session_release', 2_000]]);
    f.pending[0].answer(ok);
    await flush();
    expect(f.pending.map((p) => p.fn)).toEqual(['vault_session_abandon']);
  });

  it('lets peek and owner release through at once: they do not take the account guard', async () => {
    const f = fakeRpc();
    const rpc = serialLeaseCalls(f.rpc);
    void rpc.call('vault_session_heartbeat', { p_vault_key: 'A' }, 10_000);
    void rpc.call('vault_session_peek', { p_vault_key: 'B' }, 3_000);
    void rpc.call('vault_owner_release', { p_vault_key: 'C' }, 10_000);
    await flush();
    expect(f.pending.map((p) => p.fn).sort()).toEqual(['vault_owner_release', 'vault_session_heartbeat', 'vault_session_peek']);
  });

  it('a call that fails or throws mid-sequence does not stop the calls behind it', async () => {
    const f = fakeRpc();
    const rpc = serialLeaseCalls(f.rpc);
    const first = rpc.call('vault_session_heartbeat', { p_vault_key: 'A' }, 10_000);
    const second = rpc.call('vault_session_heartbeat', { p_vault_key: 'B' }, 10_000);
    const third = rpc.call('vault_session_heartbeat', { p_vault_key: 'C' }, 10_000);
    await flush();
    const failure: RpcResult = { ok: false, failure: { kind: 'postgres', status: 409, code: '40001', message: 'busy' } };
    f.pending[0].answer(failure);
    await flush();
    f.pending[0].fail(new Error('adapter bug'));
    await flush();
    f.pending[0].answer(ok);
    await expect(first).resolves.toEqual(failure);
    await expect(second).rejects.toThrow('adapter bug');
    await expect(third).resolves.toEqual(ok);
    expect(f.most()).toBe(1);
  });
});
