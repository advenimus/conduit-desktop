// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HOST_SEEN_MAX, Hub, LOOKUP_LANE, type Member, type Port } from '../hub.ts';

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
  /** A socket keeps the first close it was given. */
  close(code: number, reason: string) {
    this.closed ??= [code, reason];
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

const member = (userId: string, role: 'host' | 'remote' | 'lookup', linkId = 'l1', hostId = 'h1'): Member & { port: FakePort } => ({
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
    for (const o of others) expect(o.port.frames()).toEqual([]);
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
    expect(remote.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }, { type: 'peer', state: 'up' }, { type: 'peer', state: 'up' }]);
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

describe('when a host was last seen', () => {
  it('tells a remote that joins while its host is away when the relay last saw that host, from memory only', () => {
    const { h, advance } = hub();
    const first = member('u', 'remote');
    h.join(first);
    expect(first.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }]);
    h.leave(first);
    const host = member('u', 'host');
    advance(1_000);
    h.join(host);
    advance(5_000);
    h.leave(host);
    advance(60_000);
    const later = member('u', 'remote');
    h.join(later);
    expect(later.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: 6_000 }]);
    expect(host.port.controls()).toEqual([]);
  });

  it('tells a remote on the link when its host leaves, with the time, and the host nothing new when the remote leaves', () => {
    const { h, advance } = hub();
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    h.join(host);
    h.join(remote);
    advance(2_000);
    h.leave(host);
    expect(remote.port.controls()).toEqual([{ type: 'peer', state: 'up' }, { type: 'peer', state: 'down', lastSeenAt: 2_000 }]);
    const back = member('u', 'host');
    h.join(back);
    h.leave(remote);
    expect(back.port.controls()).toEqual([{ type: 'peer', state: 'up' }, { type: 'peer', state: 'down' }]);
  });

  it("forgets the time once the host is back, and never tells it for another user's, host's or link's host", () => {
    const { h, advance } = hub();
    const host = member('u', 'host');
    h.join(host);
    advance(3_000);
    h.leave(host);
    h.join(member('u', 'host'));
    const others = [member('v', 'remote'), member('u', 'remote', 'l2'), member('u', 'remote', 'l1', 'h2')];
    for (const o of others) {
      h.join(o);
      expect(o.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }]);
    }
  });

  it('notes no time when a remote leaves a link its host never joined', () => {
    const { h, advance } = hub();
    const first = member('u', 'remote');
    h.join(first);
    advance(4_000);
    h.leave(first);
    const later = member('u', 'remote');
    h.join(later);
    expect(later.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }]);
  });

  it('keeps a host that left again among the newest, so it is not the next one forgotten', () => {
    const { h, advance } = hub();
    const visit = (linkId: string) => {
      const host = member('u', 'host', linkId);
      h.join(host);
      advance(1);
      h.leave(host);
    };
    for (let i = 0; i < HOST_SEEN_MAX; i += 1) visit(`l${i}`);
    visit('l0');
    visit('extra');
    const again = member('u', 'remote', 'l0');
    const dropped = member('u', 'remote', 'l1');
    h.join(again);
    h.join(dropped);
    expect(again.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: HOST_SEEN_MAX + 1 }]);
    expect(dropped.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }]);
  });

  it('keeps a bounded number of times, the oldest going first', () => {
    const { h, advance } = hub();
    for (let i = 0; i < HOST_SEEN_MAX + 1; i += 1) {
      const host = member('u', 'host', `l${i}`);
      h.join(host);
      advance(1);
      h.leave(host);
    }
    const oldest = member('u', 'remote', 'l0');
    const kept = member('u', 'remote', 'l1');
    h.join(oldest);
    h.join(kept);
    expect(oldest.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: null }]);
    expect(kept.port.controls()).toEqual([{ type: 'peer', state: 'down', lastSeenAt: 2 }]);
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

describe('a lookup beside the remote', () => {
  const lookupLink = () => {
    const k = hub(100, 2);
    const host = member('u', 'host');
    const remote = member('u', 'remote');
    const lookup = member('u', 'lookup');
    k.h.join(host);
    k.h.join(remote);
    host.port.sent = [];
    remote.port.sent = [];
    k.h.join(lookup);
    return { ...k, host, remote, lookup };
  };

  it("joins without replacing the remote's socket, hears the host is up, and the host and remote hear nothing", () => {
    const { remote, lookup, host } = lookupLink();
    expect(remote.port.closed).toBeNull();
    expect(lookup.port.controls()).toEqual([{ type: 'peer', state: 'up' }]);
    expect(host.port.sent).toEqual([]);
    expect(remote.port.sent).toEqual([]);
  });

  it("carries the lookup's frames to the host behind the lane byte, and the host's lane frames back without it", () => {
    const { h, host, remote, lookup } = lookupLink();
    expect(h.forward(lookup, Buffer.from([1, 9, 9]))).toBe('sent');
    expect(host.port.frames()).toEqual([Buffer.from([LOOKUP_LANE, 1, 9, 9])]);
    expect(h.forward(host, Buffer.from([LOOKUP_LANE, 2, 7]))).toBe('sent');
    expect(lookup.port.frames()).toEqual([Buffer.from([2, 7])]);
    expect(h.forward(host, Buffer.from([3, 5]))).toBe('sent');
    expect(remote.port.frames()).toEqual([Buffer.from([3, 5])]);
    expect(lookup.port.frames()).toHaveLength(1);
  });

  it('never lets the remote or the host pose as the lookup lane', () => {
    const { h, host, remote, lookup } = lookupLink();
    expect(h.forward(remote, Buffer.from([LOOKUP_LANE, 1]))).toBe('no-peer');
    expect(host.port.frames()).toEqual([]);
    expect(h.forward(host, Buffer.from([LOOKUP_LANE]))).toBe('no-peer');
    expect(h.forward(lookup, Buffer.from([LOOKUP_LANE, 3]))).toBe('no-peer');
    expect(lookup.port.frames()).toEqual([]);
    expect(remote.port.frames()).toEqual([]);
  });

  it("drops the host's lane frames when no lookup is on the link", () => {
    const k = hub();
    const host = member('u', 'host');
    k.h.join(host);
    expect(k.h.forward(host, Buffer.from([LOOKUP_LANE, 2]))).toBe('no-peer');
  });

  it("limits the lookup's handshake starts apart from the remote's, and only its handshake starts", () => {
    const { h, remote, lookup } = lookupLink();
    expect([1, 2, 3].map(() => h.forward(lookup, Buffer.from([1])))).toEqual(['sent', 'sent', 'limited']);
    expect(h.forward(lookup, Buffer.from([3]))).toBe('sent');
    expect([1, 2].map(() => h.forward(remote, Buffer.from([1])))).toEqual(['sent', 'sent']);
  });

  it('stays when the remote leaves: only its host coming and going decides', () => {
    const { h, remote, lookup } = lookupLink();
    h.leave(remote);
    expect(lookup.port.closed).toBeNull();
    expect(h.forward(lookup, Buffer.from([3]))).toBe('sent');
  });

  it('holds the lookup back while the host is behind, as for a remote, and lets it go once the host drains', () => {
    const { h, host, lookup } = lookupLink();
    h.forward(lookup, Buffer.from([3]));
    expect(lookup.port.paused).toBe(0);
    host.port.buffered = 100;
    h.forward(lookup, Buffer.from([3]));
    expect(lookup.port.paused).toBe(0);
    host.port.buffered = 1_000;
    h.forward(lookup, Buffer.from([3]));
    h.forward(lookup, Buffer.from([3]));
    expect(lookup.port.paused).toBe(1);
    host.port.drain();
    expect(lookup.port.resumed).toBe(1);
  });

  it('pauses every sender to a host past the limit, the lookup and the remote alike, and resumes them all when it drains', () => {
    const { h, advance, host, remote, lookup } = lookupLink();
    host.port.buffered = 1_000;
    h.forward(lookup, Buffer.from([3]));
    h.forward(remote, Buffer.from([3]));
    h.forward(remote, Buffer.from([3]));
    expect([lookup.port.paused, remote.port.paused]).toEqual([1, 1]);
    expect(host.port.drains).toHaveLength(1);
    host.port.drain();
    expect([lookup.port.resumed, remote.port.resumed]).toEqual([1, 1]);
    advance(5_000);
    expect(host.port.closed).toBeNull();
  });

  it('closes a host still stuck with every sender paused, once, and resumes them all', () => {
    const { h, advance, host, remote, lookup } = lookupLink();
    host.port.buffered = 1_000;
    h.forward(lookup, Buffer.from([3]));
    advance(500);
    h.forward(remote, Buffer.from([3]));
    advance(500);
    expect(host.port.closed).toEqual([1013, 'reader too slow']);
    expect(remote.port.resumed).toBe(1);
  });

  it('keeps the other senders paused when one paused sender leaves', () => {
    const { h, advance, host, remote, lookup } = lookupLink();
    host.port.buffered = 1_000;
    h.forward(lookup, Buffer.from([3]));
    h.forward(remote, Buffer.from([3]));
    h.leave(lookup);
    expect(remote.port.resumed).toBe(0);
    advance(1_000);
    expect(host.port.closed).toEqual([1013, 'reader too slow']);
    expect([remote.port.resumed, lookup.port.resumed]).toEqual([1, 0]);
  });

  it('drops an empty frame from any side', () => {
    const { h, host, remote, lookup } = lookupLink();
    expect([h.forward(host, Buffer.alloc(0)), h.forward(remote, Buffer.alloc(0)), h.forward(lookup, Buffer.alloc(0))]).toEqual(['no-peer', 'no-peer', 'no-peer']);
    expect([...host.port.frames(), ...remote.port.frames(), ...lookup.port.frames()]).toEqual([]);
  });

  it('replaces an older lookup with 4409 and leaves the remote alone', () => {
    const { h, remote, lookup } = lookupLink();
    const newer = member('u', 'lookup');
    h.join(newer);
    expect(lookup.port.closed).toEqual([4409, 'replaced by a newer connection']);
    expect(remote.port.closed).toBeNull();
    h.leave(lookup);
    expect(h.forward(newer, Buffer.from([3]))).toBe('sent');
  });

  it('ends the lookup when the host leaves, telling it the host is down; the remote stays', () => {
    const { h, host, remote, lookup } = lookupLink();
    h.leave(host);
    expect(lookup.port.controls().at(-1)).toEqual({ type: 'peer', state: 'down' });
    expect(lookup.port.closed).toEqual([1000, 'host left']);
    expect(remote.port.closed).toBeNull();
    expect(h.socketsOf('u')).toBe(1);
    h.leave(lookup);
    expect(h.socketsOf('u')).toBe(1);
  });

  it('tells the host nothing when the lookup leaves, and counts it among the user sockets while on', () => {
    const { h, host, lookup } = lookupLink();
    expect(h.socketsOf('u')).toBe(3);
    h.leave(lookup);
    expect(host.port.sent).toEqual([]);
    expect(h.socketsOf('u')).toBe(2);
  });

  it('says whether the host of a link is on the relay', () => {
    const { h } = lookupLink();
    expect(h.hostOn({ userId: 'u', hostId: 'h1', linkId: 'l1' })).toBe(true);
    expect(h.hostOn({ userId: 'u', hostId: 'h1', linkId: 'l2' })).toBe(false);
    expect(h.hostOn({ userId: 'u', hostId: 'h2', linkId: 'l1' })).toBe(false);
    expect(h.hostOn({ userId: 'v', hostId: 'h1', linkId: 'l1' })).toBe(false);
  });

  it('cuts the lookup with the rest of the link', () => {
    const { h, lookup } = lookupLink();
    expect(h.cut('u', 'l1', 4404, 'link removed')).toBe(3);
    expect(lookup.port.closed).toEqual([4404, 'link removed']);
  });

  it('closes a lookup that cannot keep up with 1013 rather than holding the host back', () => {
    const { h, host, lookup } = lookupLink();
    lookup.port.buffered = 100;
    h.forward(host, Buffer.from([LOOKUP_LANE, 3]));
    expect(lookup.port.closed).toBeNull();
    lookup.port.buffered = 1_000;
    expect(h.forward(host, Buffer.from([LOOKUP_LANE, 3]))).toBe('sent');
    expect(host.port.paused).toBe(0);
    expect(lookup.port.closed).toEqual([1013, 'reader too slow']);
    expect(h.socketsOf('u')).toBe(2);
  });
});
