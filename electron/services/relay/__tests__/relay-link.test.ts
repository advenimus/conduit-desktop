// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelayLink, type RelayLinkState, type RelaySocketEvents } from '../relay-link.js';
import type { RelayGrant } from '../relay-token.js';
import { LIVE_ANSWER_GRACE_MS } from '../relay-backoff.js';
import { systemWakes, type SystemWakes } from '../relay-resume.js';

interface FakeSocket {
  url: string;
  headers: Record<string, string>;
  events: RelaySocketEvents;
  sent: (Uint8Array | string)[];
  closedWith: number | null;
}

function harness(opts: { tokens?: (RelayGrant | null)[]; random?: () => number; silenceMs?: number; serverDown?: () => boolean; wakes?: SystemWakes } = {}) {
  const wakes = new Set<() => void>();
  const sockets: FakeSocket[] = [];
  let tokenAsks = 0;
  const tokens = [...(opts.tokens ?? [])];
  let minted = 0;
  const frames: Buffer[] = [];
  const peers: boolean[] = [];
  const states: RelayLinkState[] = [];
  const link = new RelayLink({
    url: 'ws://relay.test/v1/relay/link?host=h&link=l&role=host',
    getToken: async () => {
      tokenAsks += 1;
      if (opts.serverDown?.()) return null;
      if (tokens.length > 0) return tokens.shift()!;
      minted += 1;
      return { token: `token-${minted}`, live: true };
    },
    openSocket: (url, headers, events) => {
      const s: FakeSocket = { url, headers, events, sent: [], closedWith: null };
      sockets.push(s);
      return {
        send: (d) => void s.sent.push(d),
        close: (code) => void (s.closedWith = code ?? 1000),
        terminate: () => void (s.closedWith = 1006),
      };
    },
    onFrame: (f) => void frames.push(f),
    onPeer: (up) => void peers.push(up),
    onState: (s) => void states.push(s),
    random: opts.random ?? (() => 1),
    ...(opts.silenceMs === undefined ? {} : { silenceMs: opts.silenceMs }),
    onResume: (listener) => {
      wakes.add(listener);
      const heard = opts.wakes?.onResume(listener);
      return () => {
        wakes.delete(listener);
        heard?.();
      };
    },
    ...(opts.wakes ? { lookForSleep: opts.wakes.look } : {}),
  });
  const latest = () => sockets[sockets.length - 1]!;
  /** The computer wakes, as Electron's powerMonitor says. */
  const wake = () => wakes.forEach((listener) => listener());
  return { link, sockets, asks: () => tokenAsks, frames, peers, states, latest, wake, wakes };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the desktop side of a relay link', () => {
  it('opens the link with a relay token as a bearer header and passes frames both ways', async () => {
    const h = harness();
    h.link.start();
    await flush();
    expect(h.sockets).toHaveLength(1);
    expect(h.latest().headers).toEqual({ authorization: 'Bearer token-1' });
    expect(h.link.send(Uint8Array.from([3, 1]))).toBe(false);
    h.latest().events.onOpen();
    expect(h.link.send(Uint8Array.from([3, 1]))).toBe(true);
    expect(h.latest().sent).toEqual([Uint8Array.from([3, 1])]);
    h.latest().events.onMessage(Buffer.from([3, 2]), true);
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'peer', state: 'up' })), false);
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'peer', state: 'down' })), false);
    expect(h.frames).toEqual([Buffer.from([3, 2])]);
    expect(h.peers).toEqual([true, false]);
    expect(h.link.state).toBe('open');
  });

  it('reconnects after a dropped link, waiting longer after each failed try', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onClose(1006);
    expect(h.link.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(499);
    expect(h.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sockets).toHaveLength(2);

    h.latest().events.onClose(1006);
    await vi.advanceTimersByTimeAsync(999);
    expect(h.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sockets).toHaveLength(3);

    h.latest().events.onOpen();
    expect(h.link.state).toBe('open');
    await vi.advanceTimersByTimeAsync(60_000);
    h.latest().events.onClose(1012);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.sockets).toHaveLength(4);
  });

  it('backs off from the start again only after a link stayed open a minute, so a relay that opens and drops at once cannot speed it up', async () => {
    const h = harness();
    h.link.start();
    await flush();
    const waits: number[] = [];
    for (let i = 0; i < 3; i++) {
      h.latest().events.onOpen();
      h.latest().events.onClose(1000);
      const before = h.sockets.length;
      let waited = 0;
      while (h.sockets.length === before) {
        await vi.advanceTimersByTimeAsync(100);
        waited += 100;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([500, 1_000, 2_000]);
  });

  it('spreads reconnects with full jitter and never waits past the cap', async () => {
    const h = harness({ random: () => 0.5 });
    h.link.start();
    await flush();
    for (let i = 0; i < 12; i++) {
      h.latest().events.onClose(1006);
      await vi.advanceTimersByTimeAsync(30_000);
    }
    expect(h.sockets).toHaveLength(13);
    h.latest().events.onClose(1006);
    const before = h.sockets.length;
    await vi.advanceTimersByTimeAsync(14_999);
    expect(h.sockets).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sockets).toHaveLength(before + 1);
  });

  it('mints a new relay token for every join, so a refused one is never sent again', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onRefused(401, null);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.asks()).toBe(2);
    expect(h.latest().headers.authorization).toBe('Bearer token-2');
    h.latest().events.onOpen();
    h.latest().events.onClose(4401);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.latest().headers.authorization).toBe('Bearer token-3');
    h.latest().events.onOpen();
    h.latest().events.onClose(1006);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.latest().headers.authorization).toBe('Bearer token-4');
  });

  it('waits at least as long as Retry-After when the relay is busy', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onRefused(503, 7);
    await vi.advanceTimersByTimeAsync(7_499);
    expect(h.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sockets).toHaveLength(2);
  });

  it('sends a fresh relay token over the link two minutes before the current one expires', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    const expiresAt = Date.now() + 5 * 60_000;
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'session', expiresAt })), false);
    await vi.advanceTimersByTimeAsync(3 * 60_000 - 1);
    expect(h.latest().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-2' })]);
    expect(h.asks()).toBe(2);
  });

  it('sends it halfway to the expiry when the relay holds the link for less than the lead', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'session', expiresAt: Date.now() + 40_000 })), false);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(h.latest().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-2' })]);
  });

  it('tries the refresh again later when the relay is busy', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy', retryAfterMs: 12_000 })), false);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(h.latest().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-2' })]);
  });

  it('tries the refresh again 30 s later when the relay is busy and names no wait', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy' })), false);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(h.latest().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().sent).toHaveLength(1);
  });

  it('never refreshes sooner than 10 s or later than 3 minutes, whatever the relay asks', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy', retryAfterMs: 0 })), false);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(h.asks()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.asks()).toBe(2);
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'session', expiresAt: Number.MAX_SAFE_INTEGER })), false);
    await vi.advanceTimersByTimeAsync(3 * 60_000 - 1);
    expect(h.asks()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.asks()).toBe(3);
  });

  it('refreshes on its own clock while open, even when the relay never says when', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-2' })]);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(h.latest().sent).toHaveLength(2);
  });

  it('lets nothing the relay says put off the next refresh', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    for (let t = 0; t < 180; t++) {
      h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'session', expiresAt: Date.now() + 10 * 60_000 })), false);
      h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy', retryAfterMs: 10 * 60_000 })), false);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-2' })]);
  });

  it('mints at most 4 tokens at once and then one each 30 s, however the relay answers', async () => {
    const dropping = harness({ random: () => 0 });
    dropping.link.start();
    await flush();
    const busy = harness({ random: () => 0, silenceMs: 3_600_000 });
    busy.link.start();
    await flush();
    busy.latest().events.onOpen();
    for (let t = 0; t < 300; t++) {
      const s = dropping.latest();
      if (s.closedWith === null) {
        s.closedWith = 1000;
        s.events.onOpen();
        s.events.onClose(1000);
      }
      busy.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy', retryAfterMs: 0 })), false);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(dropping.asks()).toBeLessThanOrEqual(4 + 10);
    expect(busy.asks()).toBeLessThanOrEqual(4 + 10);
    expect(busy.asks()).toBeGreaterThan(5);
  });

  it('stops for good, closing the link, once a token it mints no longer lists the link', async () => {
    const onJoin = harness({ tokens: [{ token: 'gone', live: false }] });
    onJoin.link.start();
    await flush();
    expect(onJoin.sockets).toHaveLength(0);
    expect(onJoin.link.state).toBe('stopped');
    expect(onJoin.states.at(-1)).toBe('stopped');

    const onRefresh = harness({ silenceMs: 3_600_000 });
    const details: (string | undefined)[] = [];
    const link = new RelayLink({
      url: 'ws://relay.test/v1/relay/link?host=h&link=l&role=host',
      getToken: async () => (details.length === 0 ? { token: 'first', live: true } : { token: 'later', live: false }),
      openSocket: (url, headers, events) => {
        const s = { url, headers, events, sent: [] as (Uint8Array | string)[], closedWith: null as number | null };
        onRefresh.sockets.push(s);
        return { send: (d) => void s.sent.push(d), close: (code) => void (s.closedWith = code ?? 1000), terminate: () => void (s.closedWith = 1006) };
      },
      onFrame: () => {},
      onState: (state, detail) => {
        if (state === 'open') details.push('open');
        if (state === 'stopped') details.push(detail);
      },
      silenceMs: 3_600_000,
    });
    link.start();
    await flush();
    onRefresh.latest().events.onOpen();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(onRefresh.latest().sent).toEqual([]);
    expect(onRefresh.latest().closedWith).toBe(1000);
    expect(details).toEqual(['open', 'link']);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(onRefresh.sockets).toHaveLength(1);
  });

  it('stops for good when the server has no such pairing, on joining or on a refresh', async () => {
    const onJoin = harness({ tokens: [{ token: null, live: false }] });
    onJoin.link.start();
    await flush();
    expect(onJoin.sockets).toHaveLength(0);
    expect(onJoin.link.state).toBe('stopped');

    const onRefresh = harness({ tokens: [{ token: 'first', live: true }, { token: null, live: false }], silenceMs: 3_600_000 });
    onRefresh.link.start();
    await flush();
    onRefresh.latest().events.onOpen();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(onRefresh.latest().closedWith).toBe(1000);
    expect(onRefresh.link.state).toBe('stopped');
  });

  it('closes an open link once the server has given no answer for one token life, and opens it again on a live answer', async () => {
    const server = { down: false };
    const h = harness({ serverDown: () => server.down, silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    server.down = true;
    await vi.advanceTimersByTimeAsync(LIVE_ANSWER_GRACE_MS - 1);
    expect(h.latest().closedWith).toBeNull();
    expect(h.link.state).toBe('open');
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().closedWith).toBe(1000);
    expect(h.link.state).toBe('waiting');
    expect(h.latest().sent).toEqual([]);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.sockets).toHaveLength(1);
    server.down = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sockets).toHaveLength(2);
    h.link.stop();
  });

  it('keeps an open link through a short outage: a failed refresh is tried again within the grace time', async () => {
    const h = harness({ tokens: [{ token: 'first', live: true }, null], silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 10_000);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', token: 'token-1' })]);
    await vi.advanceTimersByTimeAsync(LIVE_ANSWER_GRACE_MS);
    expect(h.latest().closedWith).toBeNull();
    expect(h.sockets).toHaveLength(1);
    h.link.stop();
  });

  it('after a wake serves nothing until the server says again that the link is live', async () => {
    const server = { down: false };
    const h = harness({ serverDown: () => server.down, silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    const before = h.latest();
    before.events.onOpen();
    const asked = h.asks();
    server.down = true;
    h.wake();
    expect(before.closedWith).toBe(1000);
    expect(h.link.state).toBe('waiting');
    before.events.onMessage(Buffer.from([1]), true);
    expect(h.frames).toEqual([]);
    expect(h.link.send(new Uint8Array([2]))).toBe(false);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.asks()).toBeGreaterThan(asked);
    expect(h.sockets).toHaveLength(1);
    server.down = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sockets).toHaveLength(2);
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from([3]), true);
    expect(h.frames).toEqual([Buffer.from([3])]);
    h.link.stop();
    expect(h.wakes.size).toBe(0);
  });

  it('sees a sleep that no wake event reported, before it serves a frame that came in on waking', async () => {
    const clock = { wall: 0, mono: 0 };
    const ticks: (() => void)[] = [];
    const wakes = systemWakes({ wall: () => clock.wall, mono: () => clock.mono, every: (_ms, tick) => { ticks.push(tick); return () => ticks.splice(0); } });
    const h = harness({ wakes, silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    const before = h.latest();
    before.events.onOpen();
    before.events.onMessage(Buffer.from([1]), true);
    expect(h.frames).toEqual([Buffer.from([1])]);

    // An hour asleep: the wall clock moved on, the forward-only clock did not.
    clock.wall += 60 * 60_000;
    clock.mono += 10;
    before.events.onMessage(Buffer.from([2]), true);
    expect(h.frames).toEqual([Buffer.from([1])]);
    expect(before.closedWith).toBe(1000);
    expect(h.link.state).toBe('waiting');
    h.link.stop();
    expect(ticks).toEqual([]);
  });

  it('drops its wake listener when the link is removed', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onRefused(404, null);
    expect(h.link.state).toBe('stopped');
    expect(h.wakes.size).toBe(0);
  });

  it('after a wake while its socket is still joining, serves nothing until the server says again that the link is live', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    const joining = h.latest();
    expect(h.link.state).toBe('connecting');
    const asked = h.asks();
    h.wake();
    expect(joining.closedWith).toBe(1000);
    expect(h.link.state).toBe('waiting');
    joining.events.onOpen();
    joining.events.onMessage(Buffer.from([1]), true);
    expect(h.link.state).toBe('waiting');
    expect(h.frames).toEqual([]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.asks()).toBeGreaterThan(asked);
    expect(h.sockets).toHaveLength(2);
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from([2]), true);
    expect(h.frames).toEqual([Buffer.from([2])]);
    h.link.stop();
  });

  it('a wake leaves a link that is not open as it is', async () => {
    const h = harness({ tokens: [null] });
    h.link.start();
    await flush();
    h.wake();
    expect(h.sockets).toHaveLength(0);
    expect(h.link.state).toBe('waiting');
    h.link.stop();
  });

  it("keeps refreshing on time and minting within its budget when the computer's clock is set back", async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    vi.setSystemTime(new Date('2026-12-03T11:00:00Z'));
    for (let i = 1; i <= 4; i += 1) {
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(h.latest().sent).toHaveLength(i);
    }
    expect(h.latest().closedWith).toBeNull();
    expect(h.link.state).toBe('open');
    h.link.stop();
  });

  it('waits while it has no relay token (signed out, or the server could not give one) and tries again later', async () => {
    const h = harness({ tokens: [null] });
    h.link.start();
    await flush();
    expect(h.sockets).toHaveLength(0);
    expect(h.link.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(500);
    expect(h.sockets).toHaveLength(1);
  });

  it('stops for good when the link is removed or another connection replaced it', async () => {
    const removed = harness();
    removed.link.start();
    await flush();
    removed.latest().events.onRefused(404, null);
    const replaced = harness();
    replaced.link.start();
    await flush();
    replaced.latest().events.onOpen();
    replaced.latest().events.onClose(4409);
    const gone = harness();
    gone.link.start();
    await flush();
    gone.latest().events.onOpen();
    gone.latest().events.onClose(4404);
    await vi.advanceTimersByTimeAsync(120_000);
    expect([removed, replaced, gone].map((h) => [h.sockets.length, h.link.state])).toEqual([
      [1, 'stopped'],
      [1, 'stopped'],
      [1, 'stopped'],
    ]);
  });

  it('keeps trying slowly while the plan does not include pairing', async () => {
    const h = harness({ random: () => 1 });
    h.link.start();
    await flush();
    h.latest().events.onRefused(403, null);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(h.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.sockets).toHaveLength(2);
  });

  it('drops and reconnects a link the relay has gone quiet on', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    await vi.advanceTimersByTimeAsync(60_000);
    h.latest().events.onPing();
    await vi.advanceTimersByTimeAsync(74_999);
    expect(h.latest().closedWith).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().closedWith).toBe(1006);
    h.latest().events.onClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.sockets).toHaveLength(2);
  });

  it('closes the link and never reconnects after stop', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.link.stop();
    expect(h.latest().closedWith).toBe(1000);
    h.latest().events.onClose(1000);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.link.state).toBe('stopped');
    expect(h.link.send(Uint8Array.from([3]))).toBe(false);
  });

  it('ignores events from a socket it already left behind', async () => {
    const h = harness();
    h.link.start();
    await flush();
    const first = h.latest();
    first.events.onOpen();
    first.events.onClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    first.events.onMessage(Buffer.from([3, 9]), true);
    first.events.onClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.frames).toEqual([]);
    expect(h.sockets).toHaveLength(2);
  });
});
