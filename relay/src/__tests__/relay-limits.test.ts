// @vitest-environment node
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { ids, setUp, sleep } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink, type Opened } from './relay-client.ts';

const status = (r: Awaited<ReturnType<typeof openLink>>) => (isOpen(r) ? 'open' : r.status);

describe('the relay protects the backend in a reconnect storm', () => {
  it('never runs more than its cap of Appwrite calls at once, and every link still comes back', async () => {
    const { appwrite, base } = await setUp({ appwriteConcurrency: 4 });
    appwrite.delayMs = 20;
    const links = Array.from({ length: 30 }, () => {
      const l = ids();
      return { ...l, jwt: appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] }) };
    });
    const opened = await Promise.all(links.map((l) => openLink(base, { jwt: l.jwt, host: l.host, link: l.link, role: 'host' })));
    expect(opened.map(status).every((s) => s === 'open')).toBe(true);
    expect(appwrite.peakInFlight).toBeLessThanOrEqual(4);
    expect(appwrite.peakInFlight).toBeGreaterThan(1);
    for (const o of opened) if (isOpen(o)) o.socket.close();
  });

  it('answers 503 with Retry-After once its queue of waiting calls is full', async () => {
    const { appwrite, base } = await setUp({ appwriteConcurrency: 1, appwriteQueue: 1, retryAfterSeconds: 7 });
    appwrite.holdCalls = true;
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const first = openLink(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const second = openLink(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    await sleep(100);
    const third = await openLink(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    expect(isOpen(third) ? 'open' : [third.status, third.retryAfter]).toEqual([503, '7']);
    appwrite.release();
    const both = await Promise.all([first, second]);
    expect(both.map(status)).toEqual(['open', 'open']);
    for (const o of both) if (isOpen(o)) o.socket.close();
  });

  it("asks for one user's plan and links once for all their links at the same time", async () => {
    const { appwrite, base } = await setUp();
    const user = randomUUID();
    const host = randomUUID();
    const linkIds = Array.from({ length: 8 }, () => randomUUID());
    const jwt = appwrite.user(user, { links: linkIds.map((id) => ({ id, host_id: host })) });
    const opened = await Promise.all(linkIds.map((link) => mustOpen(base, { jwt, host, link, role: 'host' })));
    expect(appwrite.accessCalls).toBe(1);
    expect(appwrite.accountCalls).toBe(8);
    for (const o of opened) o.socket.close();
  });

  it('refuses past the per-user cap with 429 and past the total cap with 503', async () => {
    const { appwrite, base } = await setUp({ maxSocketsPerUser: 2, maxSockets: 3 });
    const user = randomUUID();
    const host = randomUUID();
    const linkIds = [randomUUID(), randomUUID()];
    const jwt = appwrite.user(user, { links: linkIds.map((id) => ({ id, host_id: host })) });
    const kept: Opened[] = [await mustOpen(base, { jwt, host, link: linkIds[0]!, role: 'host' })];
    kept.push(await mustOpen(base, { jwt, host, link: linkIds[0]!, role: 'remote' }));
    expect(status(await openLink(base, { jwt, host, link: linkIds[1]!, role: 'host' }))).toBe(429);

    const other = ids();
    const otherJwt = appwrite.user(other.user, { links: [{ id: other.link, host_id: other.host }] });
    kept.push(await mustOpen(base, { jwt: otherJwt, host: other.host, link: other.link, role: 'host' }));
    expect(status(await openLink(base, { jwt: otherJwt, host: other.host, link: other.link, role: 'remote' }))).toBe(503);
    for (const o of kept) o.socket.close();
  });

  it('keeps one user to the per-user cap when their upgrades arrive together', async () => {
    const { appwrite, relay, base } = await setUp({ maxSocketsPerUser: 2 });
    appwrite.delayMs = 20;
    const user = randomUUID();
    const host = randomUUID();
    const linkIds = Array.from({ length: 6 }, () => randomUUID());
    const jwt = appwrite.user(user, { links: linkIds.map((id) => ({ id, host_id: host })) });
    const opened = await Promise.all(linkIds.map((link) => openLink(base, { jwt, host, link, role: 'host' })));
    expect(opened.map(status).filter((s) => s === 'open')).toHaveLength(2);
    expect(opened.map(status).filter((s) => s === 429)).toHaveLength(4);
    expect(relay.stats().sockets).toBe(2);
    for (const o of opened) if (isOpen(o)) o.socket.close();
  });
});

describe('the relay keeps one stuck reader from hurting anyone else', () => {
  it('stops reading from the sender while the reader is behind, then closes a stuck reader with 1013', async () => {
    const { appwrite, relay, base } = await setUp({ backpressureBytes: 64 * 1024, stuckReaderMs: 800 });
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const host = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    await host.nextControl('peer');
    remote.socket.pause();

    const frame = Buffer.alloc(60_000, 3);
    const deadline = Date.now() + 400;
    while (Date.now() < deadline) {
      if (host.socket.bufferedAmount < 8 * 1024 * 1024) host.socket.send(frame);
      await sleep(1);
    }
    const forwardedWhileHeld = relay.stats().forwarded;
    await sleep(200);
    expect(relay.stats().forwarded - forwardedWhileHeld).toBeLessThanOrEqual(1);
    expect(forwardedWhileHeld * frame.length).toBeLessThan(32 * 1024 * 1024);
    expect(host.socket.bufferedAmount).toBeGreaterThan(0);

    expect(await host.nextControl('peer', 2_000)).toEqual({ type: 'peer', state: 'down' });
    remote.socket.resume();
    expect((await remote.closed).code).toBe(1013);
    host.socket.close();
  });

  it('lets the sender go on once a slow reader catches up', async () => {
    const { appwrite, base } = await setUp({ backpressureBytes: 64 * 1024, stuckReaderMs: 5_000 });
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const host = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    await host.nextControl('peer');
    remote.socket.pause();
    const frame = Buffer.alloc(60_000, 3);
    for (let i = 0; i < 100; i++) host.socket.send(frame);
    await sleep(200);
    expect(remote.frames.length).toBe(0);
    remote.socket.resume();
    await new Promise<void>((resolve) => {
      const tick = () => (remote.frames.length >= 100 ? resolve() : setTimeout(tick, 10));
      tick();
    });
    expect(remote.frames.every((f) => f.equals(frame))).toBe(true);
    host.socket.close();
    remote.socket.close();
  });
});

describe('the relay limits what one link may do', () => {
  it('drops handshake starts past the burst and passes every other frame', async () => {
    const { appwrite, relay, base } = await setUp({ handshakeBurst: 2, handshakeRefillMs: 60_000 });
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const host = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    await host.nextControl('peer');
    for (let i = 0; i < 4; i++) remote.socket.send(Buffer.from([1, i]));
    remote.socket.send(Buffer.from([3, 9]));
    await host.nextFrame();
    await host.nextFrame();
    expect((await host.nextFrame()).equals(Buffer.from([3, 9]))).toBe(true);
    expect(host.frames.map((f) => [...f])).toEqual([[1, 0], [1, 1], [3, 9]]);
    expect(relay.stats().limited).toBe(2);
    host.socket.close();
    remote.socket.close();
  });

  it('closes a link that sends a frame over 65,544 bytes (1009) or a text message it does not know (1008)', async () => {
    const { appwrite, base } = await setUp();
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const big = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    big.socket.send(Buffer.alloc(65_545, 3));
    expect((await big.closed).code).toBe(1009);
    const chatty = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    chatty.socket.send('hello');
    expect((await chatty.closed).code).toBe(1008);
  });

  it('replaces an older socket for the same side of a link with 4409', async () => {
    const { appwrite, base } = await setUp();
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const older = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const newer = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    expect((await older.closed).code).toBe(4409);
    const remote = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'remote' });
    remote.socket.send(Buffer.from([3, 7]));
    expect([...(await newer.nextFrame())]).toEqual([3, 7]);
    newer.socket.close();
    remote.socket.close();
  });

  it('ends a socket that stops answering pings', async () => {
    const { appwrite, relay, base } = await setUp({ pingMs: 100 });
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const url = `${base}/link?host=${l.host}&link=${l.link}&role=host`;
    const silent = new WebSocket(url, { headers: { authorization: `Bearer ${jwt}` }, autoPong: false });
    await new Promise((resolve) => silent.once('open', resolve));
    const closed = new Promise<number>((resolve) => silent.once('close', (code) => resolve(code)));
    expect(await closed).toBe(1006);
    await sleep(50);
    expect(relay.stats().sockets).toBe(0);
  });
});

describe('the relay answers pings only while it can send', () => {
  it('stops answering a socket that pings without reading once its queue passes the limit, and closes it with 1008', async () => {
    const { appwrite, base } = await setUp({ backpressureBytes: 64 * 1024 });
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const url = `${base}/link?host=${l.host}&link=${l.link}&role=host`;
    const flooder = new WebSocket(url, { headers: { authorization: `Bearer ${jwt}` }, autoPong: false });
    await new Promise((resolve) => flooder.once('open', resolve));
    let pongs = 0;
    flooder.on('pong', () => (pongs += 1));
    const closed = new Promise<number>((resolve) => flooder.once('close', (code) => resolve(code)));
    flooder.pause();
    const payload = Buffer.alloc(125, 7);
    const sent = 200_000;
    for (let i = 0; i < sent; i += 1) {
      flooder.ping(payload);
      if (i % 2_000 === 0) await sleep(1);
    }
    await sleep(300);
    flooder.resume();
    expect(await closed).toBe(1008);
    expect(pongs).toBeLessThan(sent / 4);
  });
});

describe('the relay stays up and goes down gently', () => {
  it('answers its health check while Appwrite is down, and 503 once it starts stopping', async () => {
    const { appwrite, http, stop } = await setUp();
    appwrite.down = true;
    const res = await fetch(`${http}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', sockets: 0, links: 0 });
    expect(appwrite.requests).toBe(0);
    const stopping = stop(300);
    const during = await fetch(`${http}/health`).catch(() => null);
    expect(during === null || during.status === 503).toBe(true);
    await stopping;
  });

  it('closes every link with 1012 on stop, spread out over time', async () => {
    const { appwrite, base, stop } = await setUp();
    const opened = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const l = ids();
        const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
        return mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
      }),
    );
    const at: number[] = [];
    const closes = opened.map((o) => o.closed.then((c) => (at.push(Date.now()), c.code)));
    await stop(400);
    expect(await Promise.all(closes)).toEqual([1012, 1012, 1012, 1012]);
    expect(Math.max(...at) - Math.min(...at)).toBeGreaterThanOrEqual(250);
  });

  it('refuses new links while stopping', async () => {
    const { appwrite, base, stop } = await setUp();
    const l = ids();
    const jwt = appwrite.user(l.user, { links: [{ id: l.link, host_id: l.host }] });
    const keep = await mustOpen(base, { jwt, host: l.host, link: l.link, role: 'host' });
    const stopping = stop(500);
    const late = await openLink(base, { jwt, host: l.host, link: l.link, role: 'remote' }).catch(() => null);
    expect(late === null || (!isOpen(late) && late.status === 503)).toBe(true);
    await stopping;
    expect((await keep.closed).code).toBe(1012);
  });
});
