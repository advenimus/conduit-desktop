// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { RealtimeHandlers, RealtimeHost, RealtimeStatus } from '../host.js';
import { shareRealtime } from '../realtime-shared.js';
import { MemoryLogger } from '../../sync/__tests__/host-fakes.js';

function fakeInner() {
  const subs: { deviceId: string; handlers: RealtimeHandlers; closed: boolean }[] = [];
  const inner: RealtimeHost = {
    subscribeOwnSessionRows(deviceId, handlers) {
      const sub = { deviceId, handlers, closed: false };
      subs.push(sub);
      return { unsubscribe: () => void (sub.closed = true) };
    },
  };
  return { inner, subs, open: () => subs.filter((s) => !s.closed) };
}

function recorder() {
  const rows: string[] = [];
  const statuses: RealtimeStatus[] = [];
  const handlers: RealtimeHandlers = {
    onUpdate: (row) => rows.push(String(row.vault_key)),
    onStatus: (s) => statuses.push(s),
  };
  return { rows, statuses, handlers };
}

describe('shareRealtime', () => {
  it('opens one subscription for the device however many vaults listen, and routes each row to its vault', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    const a = recorder();
    const b = recorder();
    rt.subscribeOwnSessionRows('dev-1', a.handlers, 'vault-a');
    rt.subscribeOwnSessionRows('dev-1', b.handlers, 'VAULT-B');
    expect(f.open()).toHaveLength(1);
    expect(f.open()[0].deviceId).toBe('dev-1');

    f.subs[0].handlers.onUpdate({ vault_key: 'VAULT-A' });
    f.subs[0].handlers.onUpdate({ vault_key: 'vault-b' });
    f.subs[0].handlers.onUpdate({ vault_key: 'vault-c' });
    f.subs[0].handlers.onUpdate({});
    expect(a.rows).toEqual(['VAULT-A']);
    expect(b.rows).toEqual(['vault-b']);
  });

  it('a listener that names no vault gets every row', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    const all = recorder();
    rt.subscribeOwnSessionRows('dev-1', all.handlers);
    f.subs[0].handlers.onUpdate({ vault_key: 'x' });
    f.subs[0].handlers.onUpdate({ vault_key: 'y' });
    expect(all.rows).toEqual(['x', 'y']);
  });

  it('every listener hears the status, and one that joins later hears the last status at once', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    const a = recorder();
    rt.subscribeOwnSessionRows('dev-1', a.handlers, 'a');
    f.subs[0].handlers.onStatus('subscribed');
    const b = recorder();
    rt.subscribeOwnSessionRows('dev-1', b.handlers, 'b');
    f.subs[0].handlers.onStatus('error');
    expect(a.statuses).toEqual(['subscribed', 'error']);
    expect(b.statuses).toEqual(['subscribed', 'error']);
  });

  it('closes the subscription only when the last vault stops listening, and opens a new one for the next', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    const a = recorder();
    const subA = rt.subscribeOwnSessionRows('dev-1', a.handlers, 'a');
    const subB = rt.subscribeOwnSessionRows('dev-1', recorder().handlers, 'b');
    subA.unsubscribe();
    subA.unsubscribe();
    expect(f.open()).toHaveLength(1);
    f.subs[0].handlers.onUpdate({ vault_key: 'a' });
    expect(a.rows).toEqual([]);
    subB.unsubscribe();
    expect(f.open()).toHaveLength(0);
    rt.subscribeOwnSessionRows('dev-1', recorder().handlers, 'c');
    expect(f.subs).toHaveLength(2);
    expect(f.open()).toHaveLength(1);
  });

  it('a new subscription after the last one closed does not replay the old status', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    rt.subscribeOwnSessionRows('dev-1', recorder().handlers, 'a').unsubscribe();
    f.subs[0].handlers.onStatus('subscribed');
    const b = recorder();
    rt.subscribeOwnSessionRows('dev-1', b.handlers, 'b');
    expect(b.statuses).toEqual([]);
  });

  it('a listener that throws does not keep the row from the others', () => {
    const f = fakeInner();
    const logger = new MemoryLogger();
    const rt = shareRealtime(f.inner, logger);
    rt.subscribeOwnSessionRows('dev-1', { onUpdate: () => { throw new RangeError('boom'); }, onStatus: () => { throw 'plain'; } }, 'a');
    const b = recorder();
    rt.subscribeOwnSessionRows('dev-1', b.handlers);
    f.subs[0].handlers.onUpdate({ vault_key: 'a' });
    f.subs[0].handlers.onStatus('subscribed');
    expect(b.rows).toEqual(['a']);
    expect(b.statuses).toEqual(['subscribed']);
    expect(logger.entries.filter((e) => e.level === 'error')).toEqual([
      { level: 'error', message: '[vault-session] realtime row handler failed', meta: { name: 'RangeError' } },
      { level: 'error', message: '[vault-session] realtime status handler failed', meta: { name: 'string' } },
    ]);
    expect(logger.unprefixed()).toEqual([]);
  });

  it('keeps separate subscriptions per device id', () => {
    const f = fakeInner();
    const rt = shareRealtime(f.inner, new MemoryLogger());
    rt.subscribeOwnSessionRows('dev-1', recorder().handlers, 'a');
    rt.subscribeOwnSessionRows('dev-2', recorder().handlers, 'a');
    expect(f.open().map((s) => s.deviceId)).toEqual(['dev-1', 'dev-2']);
  });
});
