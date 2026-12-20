// @vitest-environment node
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { oneLink, setUp, sleep } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink, type Opened } from './relay-client.ts';

const status = (r: Awaited<ReturnType<typeof openLink>>) => (isOpen(r) ? 'open' : r.status);

describe('the relay holds each user to their share of sockets', () => {
  it('refuses past the per-user cap with 429 and past the total cap with 503', async () => {
    const { issuer, base } = await setUp({ maxSocketsPerUser: 2, maxSockets: 3 });
    const user = randomUUID();
    const host = randomUUID();
    const linkIds = [randomUUID(), randomUUID()];
    issuer.user(user, { links: linkIds.map((id) => ({ id, host_id: host })) });
    const token = (link: string) => issuer.token(user, link);
    const kept: Opened[] = [await mustOpen(base, { token: token(linkIds[0]!), host, link: linkIds[0]!, role: 'host' })];
    kept.push(await mustOpen(base, { token: token(linkIds[0]!), host, link: linkIds[0]!, role: 'remote' }));
    expect(status(await openLink(base, { token: token(linkIds[1]!), host, link: linkIds[1]!, role: 'host' }))).toBe(429);

    const other = oneLink(issuer);
    kept.push(await mustOpen(base, { token: other.token, host: other.host, link: other.link, role: 'host' }));
    expect(status(await openLink(base, { token: other.token, host: other.host, link: other.link, role: 'remote' }))).toBe(503);
    for (const o of kept) o.socket.close();
  });

  it('keeps one user to the per-user cap when their upgrades arrive together', async () => {
    const { issuer, relay, base } = await setUp({ maxSocketsPerUser: 2 });
    const user = randomUUID();
    const host = randomUUID();
    const linkIds = Array.from({ length: 6 }, () => randomUUID());
    issuer.user(user, { links: linkIds.map((id) => ({ id, host_id: host })) });
    const opened = await Promise.all(linkIds.map((link) => openLink(base, { token: issuer.token(user, link), host, link, role: 'host' })));
    expect(opened.map(status).filter((s) => s === 'open')).toHaveLength(2);
    expect(opened.map(status).filter((s) => s === 429)).toHaveLength(4);
    expect(relay.stats().sockets).toBe(2);
    for (const o of opened) if (isOpen(o)) o.socket.close();
  });
});

describe('the relay keeps one stuck reader from hurting anyone else', () => {
  it('stops reading from the sender while the reader is behind, then closes a stuck reader with 1013', async () => {
    const { issuer, relay, base } = await setUp({ backpressureBytes: 64 * 1024, stuckReaderMs: 800 });
    const l = oneLink(issuer);
    const host = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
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
    const { issuer, base } = await setUp({ backpressureBytes: 64 * 1024, stuckReaderMs: 5_000 });
    const l = oneLink(issuer);
    const host = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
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
    const { issuer, relay, base } = await setUp({ handshakeBurst: 2, handshakeRefillMs: 60_000 });
    const l = oneLink(issuer);
    const host = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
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
    const { issuer, base } = await setUp();
    const l = oneLink(issuer);
    const big = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    big.socket.send(Buffer.alloc(65_545, 3));
    expect((await big.closed).code).toBe(1009);
    const chatty = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    chatty.socket.send('hello');
    expect((await chatty.closed).code).toBe(1008);
  });

  it('replaces an older socket for the same side of a link with 4409', async () => {
    const { issuer, base } = await setUp();
    const l = oneLink(issuer);
    const older = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const newer = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    expect((await older.closed).code).toBe(4409);
    const remote = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
    remote.socket.send(Buffer.from([3, 7]));
    expect([...(await newer.nextFrame())]).toEqual([3, 7]);
    newer.socket.close();
    remote.socket.close();
  });

  it('ends a socket that stops answering pings', async () => {
    const { issuer, relay, base } = await setUp({ pingMs: 100 });
    const l = oneLink(issuer);
    const url = `${base}/link?host=${l.host}&link=${l.link}&role=host`;
    const silent = new WebSocket(url, { headers: { authorization: `Bearer ${l.token}` }, autoPong: false });
    await new Promise((resolve) => silent.once('open', resolve));
    const closed = new Promise<number>((resolve) => silent.once('close', (code) => resolve(code)));
    expect(await closed).toBe(1006);
    await sleep(50);
    expect(relay.stats().sockets).toBe(0);
  });
});

describe('the relay answers pings only while it can send', () => {
  it('stops answering a socket that pings without reading once its queue passes the limit, and closes it with 1008', async () => {
    const { issuer, base } = await setUp({ backpressureBytes: 64 * 1024 });
    const l = oneLink(issuer);
    const url = `${base}/link?host=${l.host}&link=${l.link}&role=host`;
    const flooder = new WebSocket(url, { headers: { authorization: `Bearer ${l.token}` }, autoPong: false });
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
  it('answers its health check, and 503 once it starts stopping', async () => {
    const { http, base, issuer, stop } = await setUp({ testDiagnostics: true });
    const link = oneLink(issuer);
    const host = await mustOpen(base, { ...link, role: 'host' });
    const remote = await mustOpen(base, { ...link, role: 'remote' });
    const res = await fetch(`${http}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    const stopping = stop(300);
    const during = await fetch(`${http}/health`);
    expect(during.status).toBe(503);
    expect(await during.json()).toEqual({ status: 'unavailable' });
    const diagnostics = await fetch(`${http}/diagnostics`);
    expect(diagnostics.status).toBe(503);
    expect(await diagnostics.json()).toMatchObject({ status: 'draining' });
    await stopping;
    expect((await host.closed).code).toBe(1012);
    expect((await remote.closed).code).toBe(1012);
  });

  it('closes every link with 1012 on stop, spread out over time', async () => {
    const { issuer, base, stop } = await setUp();
    const opened = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const l = oneLink(issuer);
        return mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
      }),
    );
    const at: number[] = [];
    const closes = opened.map((o) => o.closed.then((c) => (at.push(Date.now()), c.code)));
    await stop(400);
    expect(await Promise.all(closes)).toEqual([1012, 1012, 1012, 1012]);
    expect(Math.max(...at) - Math.min(...at)).toBeGreaterThanOrEqual(250);
  });

  it('refuses new links while stopping', async () => {
    const { issuer, base, stop } = await setUp();
    const l = oneLink(issuer);
    const keep = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const stopping = stop(500);
    const late = await openLink(base, { token: l.token, host: l.host, link: l.link, role: 'remote' }).catch(() => null);
    expect(late === null || (!isOpen(late) && late.status === 503)).toBe(true);
    await stopping;
    expect((await keep.closed).code).toBe(1012);
  });
});
