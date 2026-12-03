// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Hub, type Member, type Port } from '../hub.ts';

class FakePort implements Port {
  sent: (Buffer | string)[] = [];
  buffered = 0;
  paused = 0;
  resumed = 0;
  closed: [number, string] | null = null;
  drains: (() => void)[] = [];
  send(data: Buffer | string) {
    this.sent.push(data);
  }
  pause() {
    this.paused += 1;
  }
  resume() {
    this.resumed += 1;
  }
  onDrain(cb: () => void) {
    this.drains.push(cb);
  }
  close(code: number, reason: string) {
    this.closed = [code, reason];
  }
  drain() {
    this.buffered = 0;
    for (const cb of this.drains.splice(0)) cb();
  }
  controls() {
    return this.sent.filter((s): s is string => typeof s === 'string').map((s) => JSON.parse(s));
  }
  frames() {
    return this.sent.filter((s): s is Buffer => typeof s !== 'string');
  }
}

function hub(limit = 100, burst = 3) {
  let t = 0;
  const timers: { fn: () => void; at: number; cancelled: boolean }[] = [];
  const h = new Hub({
    backpressureBytes: limit,
    stuckReaderMs: 1_000,
    handshakeBurst: burst,
    handshakeRefillMs: 1_000,
    now: () => t,
    setTimer: (fn, ms) => {
      const timer = { fn, at: t + ms, cancelled: false };
      timers.push(timer);
      return { cancel: () => void (timer.cancelled = true) };
    },
  });
  const advance = (ms: number) => {
    t += ms;
    for (const timer of timers.filter((x) => !x.cancelled && x.at <= t)) {
      timer.cancelled = true;
      timer.fn();
    }
  };
  return { h, advance };
}

const member = (userId: string, role: 'host' | 'remote', linkId = 'l1', hostId = 'h1'): Member & { port: FakePort } => ({
  userId,
  hostId,
  linkId,
  role,
  port: new FakePort(),
});

describe('the link table', () => {
  it('pairs one host and one remote of the same user, host and link, and tells both when the other comes and goes', () => {
    const { h } = hub();
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    h.join(host);
    expect(host.port.controls()).toEqual([]);
    h.join(remote);
    expect(host.port.controls()).toEqual([{ type: 'peer', state: 'up' }]);
    expect(remote.port.controls()).toEqual([{ type: 'peer', state: 'up' }]);
    expect([h.socketCount, h.linkCount, h.socketsOf('u')]).toEqual([2, 1, 2]);
    expect([...h.members()]).toEqual([host, remote]);
    const lone = member('u', 'remote', 'l9');
    h.join(lone);
    const loneHost = member('u', 'host', 'l8');
    h.join(loneHost);
    expect([...h.members()]).toEqual([host, remote, lone, loneHost]);
    h.leave(lone);
    h.leave(loneHost);

    expect(h.forward(remote, Buffer.from([3, 1]))).toBe('sent');
    expect(host.port.frames()).toEqual([Buffer.from([3, 1])]);
    h.leave(remote);
    expect(host.port.controls()).toEqual([{ type: 'peer', state: 'up' }, { type: 'peer', state: 'down' }]);
    expect(h.forward(host, Buffer.from([3, 2]))).toBe('no-peer');
    expect([h.socketCount, h.linkCount, h.socketsOf('u')]).toEqual([1, 1, 1]);
    h.leave(host);
    expect([h.socketCount, h.linkCount, h.socketsOf('u')]).toEqual([0, 0, 0]);
  });

  it('never forwards between different users, hosts or links', () => {
    const { h } = hub();
    const host = member('u', 'host');
    const others = [member('v', 'remote'), member('u', 'remote', 'l2'), member('u', 'remote', 'l1', 'h2')];
    h.join(host);
    for (const o of others) {
      h.join(o);
      expect(h.forward(o, Buffer.from([3]))).toBe('no-peer');
    }
    expect(h.forward(host, Buffer.from([3]))).toBe('no-peer');
    expect(host.port.sent).toEqual([]);
    for (const o of others) expect(o.port.sent).toEqual([]);
    expect(h.linkCount).toBe(4);
  });

  it("cuts every socket of one user's link, on any host, at once, and nothing of other links or users", () => {
    const { h } = hub();
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    const elsewhere = member('u', 'remote', 'l1', 'h2');
    const others = [member('u', 'remote', 'l2'), member('v', 'remote'), member('v', 'host')];
    for (const m of [host, remote, elsewhere, ...others]) h.join(m);
    expect(h.cut('u', 'l1', 4404, 'link removed')).toBe(3);
    for (const m of [host, remote, elsewhere]) expect(m.port.closed).toEqual([4404, 'link removed']);
    for (const o of others) expect(o.port.closed).toBeNull();
    expect(h.forward(remote, Buffer.from([3]))).toBe('no-peer');
    expect(host.port.frames()).toEqual([]);
    expect([h.socketCount, h.socketsOf('u'), h.socketsOf('v'), h.linkCount]).toEqual([3, 1, 2, 2]);
    expect(h.forward(others[1]!, Buffer.from([3, 1]))).toBe('sent');
    expect(h.cut('u', 'l1', 4404, 'link removed')).toBe(0);
  });

  it('replaces an older socket on the same side with 4409 and ignores its later leave', () => {
    const { h } = hub();
    const older = member('u', 'host');
    const newer = member('u', 'host');
    const remote = member('u', 'remote');
    h.join(remote);
    h.join(older);
    h.join(newer);
    expect(older.port.closed).toEqual([4409, 'replaced by a newer connection']);
    expect(h.forward(older, Buffer.from([3]))).toBe('no-peer');
    h.leave(older);
    expect(remote.port.controls()).toEqual([{ type: 'peer', state: 'up' }, { type: 'peer', state: 'up' }]);
    expect([h.socketCount, h.socketsOf('u')]).toEqual([2, 2]);
    expect(h.forward(remote, Buffer.from([3, 5]))).toBe('sent');
    expect(newer.port.frames()).toEqual([Buffer.from([3, 5])]);
    h.leave(member('u', 'host'));
    expect(h.socketCount).toBe(2);
  });

  it('limits handshake starts per link and lets every other frame through', () => {
    const { h, advance } = hub(100, 2);
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    h.join(host);
    h.join(remote);
    expect([1, 1, 1].map(() => h.forward(remote, Buffer.from([1])))).toEqual(['sent', 'sent', 'limited']);
    expect(h.forward(remote, Buffer.from([2]))).toBe('sent');
    expect(h.forward(remote, Buffer.from([3]))).toBe('sent');
    advance(1_000);
    expect(h.forward(remote, Buffer.from([1]))).toBe('sent');
    expect(host.port.frames()).toHaveLength(5);
  });
});

describe('back-pressure', () => {
  function pair(limit = 100) {
    const k = hub(limit);
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    k.h.join(host);
    k.h.join(remote);
    return { ...k, host, remote };
  }

  it('pauses the sender only once the reader is past the limit, and resumes it when the reader drains', () => {
    const { h, host, remote } = pair();
    remote.port.buffered = 100;
    h.forward(host, Buffer.from([3]));
    expect(host.port.paused).toBe(0);
    remote.port.buffered = 101;
    h.forward(host, Buffer.from([3]));
    h.forward(host, Buffer.from([3]));
    expect(host.port.paused).toBe(1);
    expect(remote.port.drains).toHaveLength(1);
    remote.port.drain();
    expect(host.port.resumed).toBe(1);
    remote.port.buffered = 101;
    h.forward(host, Buffer.from([3]));
    expect(host.port.paused).toBe(2);
  });

  it('closes a reader still stuck after the limit with 1013, takes it off the link and lets the sender go on', () => {
    const { h, advance, host, remote } = pair();
    remote.port.buffered = 1_000;
    h.forward(host, Buffer.from([3]));
    advance(999);
    expect(remote.port.closed).toBeNull();
    advance(1);
    expect(remote.port.closed).toEqual([1013, 'reader too slow']);
    expect(host.port.resumed).toBe(1);
    expect(host.port.controls().at(-1)).toEqual({ type: 'peer', state: 'down' });
    expect(h.forward(host, Buffer.from([3]))).toBe('no-peer');
    remote.port.drain();
    expect(host.port.resumed).toBe(1);
  });

  it('does not close a reader that drained in time', () => {
    const { h, advance, host, remote } = pair();
    remote.port.buffered = 1_000;
    h.forward(host, Buffer.from([3]));
    remote.port.drain();
    advance(5_000);
    expect(remote.port.closed).toBeNull();
    expect(host.port.resumed).toBe(1);
  });

  it("keeps one link's wait when a socket of another link leaves", () => {
    const k = hub();
    const a = [member('u', 'host'), member('u', 'remote')];
    const b = [member('u', 'host', 'l2'), member('u', 'remote', 'l2')];
    for (const m of [...a, ...b]) k.h.join(m);
    a[1]!.port.buffered = 1_000;
    k.h.forward(a[0]!, Buffer.from([3]));
    k.h.leave(b[1]!);
    k.advance(1_000);
    expect(a[1]!.port.closed).toEqual([1013, 'reader too slow']);
    expect(a[0]!.port.resumed).toBe(1);
  });

  it('resumes the sender when the stuck reader leaves, and forgets the wait when the sender leaves', () => {
    const one = pair();
    one.remote.port.buffered = 1_000;
    one.h.forward(one.host, Buffer.from([3]));
    one.h.leave(one.remote);
    expect(one.host.port.resumed).toBe(1);
    one.advance(5_000);
    expect(one.remote.port.closed).toBeNull();

    const two = pair();
    two.remote.port.buffered = 1_000;
    two.h.forward(two.host, Buffer.from([3]));
    two.h.leave(two.host);
    two.advance(5_000);
    expect(two.remote.port.closed).toBeNull();
    two.remote.port.drain();
    expect(two.host.port.resumed).toBe(0);
  });
});
