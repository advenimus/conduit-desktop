// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelayLink, type RelayLinkState, type RelaySocketEvents } from '../relay-link.js';

interface FakeSocket {
  url: string;
  headers: Record<string, string>;
  events: RelaySocketEvents;
  sent: (Uint8Array | string)[];
  closedWith: number | null;
}

function harness(opts: { jwts?: (string | null)[]; random?: () => number; silenceMs?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const jwtAsks: boolean[] = [];
  const jwts = [...(opts.jwts ?? [])];
  let minted = 0;
  const frames: Buffer[] = [];
  const peers: boolean[] = [];
  const states: RelayLinkState[] = [];
  const link = new RelayLink({
    url: 'ws://relay.test/v1/relay/link?host=h&link=l&role=host',
    getJwt: async ({ fresh }) => {
      jwtAsks.push(fresh);
      if (jwts.length > 0) return jwts.shift()!;
      minted += 1;
      return `jwt-${minted}`;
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
  });
  const latest = () => sockets[sockets.length - 1]!;
  return { link, sockets, jwtAsks, frames, peers, states, latest };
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
  it('opens the link with the session as a bearer header and passes frames both ways', async () => {
    const h = harness();
    h.link.start();
    await flush();
    expect(h.sockets).toHaveLength(1);
    expect(h.latest().headers).toEqual({ authorization: 'Bearer jwt-1' });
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
    h.latest().events.onClose(1012);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.sockets).toHaveLength(4);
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

  it('asks for a fresh session after the relay refuses one, and never reuses the refused one', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onRefused(401, null);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.jwtAsks).toEqual([false, true]);
    expect(h.latest().headers.authorization).toBe('Bearer jwt-2');
    h.latest().events.onOpen();
    h.latest().events.onClose(4401);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.jwtAsks).toEqual([false, true, true]);
    h.latest().events.onOpen();
    h.latest().events.onClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.jwtAsks).toEqual([false, true, true, false]);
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

  it('sends a fresh session over the link before the current one expires', async () => {
    const h = harness({ silenceMs: 3_600_000 });
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    const expiresAt = Date.now() + 15 * 60_000;
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'session', expiresAt })), false);
    await vi.advanceTimersByTimeAsync(13 * 60_000 - 1);
    expect(h.latest().sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', jwt: 'jwt-2' })]);
    expect(h.jwtAsks).toEqual([false, true]);
  });

  it('tries the refresh again later when the relay is busy', async () => {
    const h = harness();
    h.link.start();
    await flush();
    h.latest().events.onOpen();
    h.latest().events.onMessage(Buffer.from(JSON.stringify({ type: 'busy', retryAfterMs: 5_000 })), false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(h.latest().sent).toEqual([JSON.stringify({ type: 'refresh', jwt: 'jwt-2' })]);
  });

  it('waits while signed out and tries again later', async () => {
    const h = harness({ jwts: [null] });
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
