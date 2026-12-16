// @vitest-environment node
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { oneLink, setUp, sleep } from './relay-fixture.ts';
import { mustOpen } from './relay-client.ts';

const refresh = (token: string) => JSON.stringify({ type: 'refresh', token });

describe('the relay keeps what it sends a socket bounded when the socket does not read', () => {
  it('closes a socket that sends refreshes faster than the refresh interval allows with 1008', async () => {
    const { issuer, relay, base } = await setUp({ backpressureBytes: 64 * 1024, refreshIntervalMs: 10_000 });
    const l = oneLink(issuer);
    const h = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    await h.nextControl('session');
    h.socket.send(refresh(issuer.token(l.user, l.link)));
    await h.nextControl('session');
    h.socket.pause();
    for (let i = 0; i < 20_000; i += 1) {
      if (h.socket.readyState !== h.socket.OPEN) break;
      h.socket.send(refresh('x'));
      if (i % 1_000 === 0) await sleep(1);
    }
    h.socket.resume();
    const { code } = await h.closed;
    expect(code).toBe(1008);
    expect(h.controls.filter((c) => c.type === 'busy').length).toBeLessThan(5);
    await sleep(50);
    expect(relay.stats().sockets).toBe(0);
  });

  it('closes a socket too far behind to take a control message with 1013', async () => {
    const { issuer, base } = await setUp({ backpressureBytes: 64 * 1024, stuckReaderMs: 60_000 });
    const l = oneLink(issuer);
    const host = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    const remote = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
    await host.nextControl('peer');
    host.socket.pause();
    const frame = Buffer.alloc(60_000, 3);
    for (let i = 0; i < 200; i += 1) remote.socket.send(frame);
    await sleep(300);
    // A newer remote for the link: the host is told its peer is up, a control message it is too far behind to take.
    const newer = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'remote' });
    host.socket.resume();
    expect((await host.closed).code).toBe(1013);
    newer.socket.close();
    remote.socket.terminate();
  });

  it('takes a pong as a sign of life only when it answers the ping the relay sent', async () => {
    const { issuer, relay, base } = await setUp({ pingMs: 100 });
    const l = oneLink(issuer);
    const url = `${base}/link?host=${l.host}&link=${l.link}&role=host`;
    const faker = new WebSocket(url, { headers: { authorization: `Bearer ${l.token}` }, autoPong: false });
    await new Promise((resolve) => faker.once('open', resolve));
    const closed = new Promise<number>((resolve) => faker.once('close', (code) => resolve(code)));
    const pongs = setInterval(() => faker.readyState === faker.OPEN && faker.pong(Buffer.from('alive')), 20);
    const code = await closed;
    clearInterval(pongs);
    expect(code).toBe(1006);
    await sleep(50);
    expect(relay.stats().sockets).toBe(0);
  });

  it('keeps a socket that answers its pings', async () => {
    const { issuer, base } = await setUp({ pingMs: 100 });
    const l = oneLink(issuer);
    const h = await mustOpen(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    await sleep(500);
    expect(h.socket.readyState).toBe(h.socket.OPEN);
    h.socket.close();
  });
});
