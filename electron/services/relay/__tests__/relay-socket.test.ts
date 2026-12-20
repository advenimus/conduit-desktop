// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import type { RelaySocketEvents } from '../relay-link.js';
import { openRelaySocket } from '../relay-socket.js';

const servers: http.Server[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

async function server(onUpgrade: (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void) {
  const s = http.createServer();
  s.on('upgrade', onUpgrade);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  return `ws://127.0.0.1:${(s.address() as AddressInfo).port}/v1/relay/link`;
}

function recorder() {
  const log: string[] = [];
  let done!: () => void;
  const ended = new Promise<void>((r) => (done = r));
  const events: RelaySocketEvents = {
    onOpen: () => void log.push('open'),
    onMessage: (d, bin) => void log.push(bin ? `frame ${[...d].join(',')}` : `text ${d.toString()}`),
    onPing: () => void log.push('ping'),
    onRefused: (status, retry) => (log.push(`refused ${status} ${retry}`), done()),
    onClose: (code) => (log.push(`close ${code}`), done()),
  };
  return { log, events, ended };
}

describe('the socket under a relay link', () => {
  it('reports a refused upgrade once, with its status and Retry-After', async () => {
    const url = await server((_req, socket) => socket.end('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 7\r\nContent-Length: 0\r\n\r\n'));
    const r = recorder();
    openRelaySocket(url, { authorization: 'Bearer x.y.z' }, r.events);
    await r.ended;
    await new Promise((res) => setTimeout(res, 50));
    expect(r.log).toEqual(['refused 503 7']);
  });

  it('sends the headers, passes frames, text and pings, and reports the close code', async () => {
    const wss = new WebSocketServer({ noServer: true });
    let auth: string | undefined;
    const url = await server((req, socket, head) => {
      auth = req.headers.authorization;
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data) => {
          ws.send(data as Buffer, { binary: true });
          ws.ping();
          ws.send('{"type":"peer","state":"up"}');
          ws.close(4409, 'replaced');
        });
      });
    });
    const r = recorder();
    const socket = openRelaySocket(url, { authorization: 'Bearer a.b.c' }, r.events);
    await new Promise<void>((res) => {
      const tick = () => (r.log.includes('open') ? res() : setTimeout(tick, 5));
      tick();
    });
    socket.send(Uint8Array.from([3, 4]));
    await r.ended;
    expect(auth).toBe('Bearer a.b.c');
    expect(r.log).toEqual(['open', 'frame 3,4', 'ping', 'text {"type":"peer","state":"up"}', 'close 4409']);
  });

  it('stops answering a relay that pings without reading once its queue passes the limit, and closes with 1008', async () => {
    const wss = new WebSocketServer({ noServer: true, autoPong: false });
    let pongs = 0;
    const sent = 200_000;
    const closedWith = new Promise<number>((resolve) => {
      void server((req, socket, head) =>
        wss.handleUpgrade(req, socket, head, async (ws) => {
          ws.on('pong', () => (pongs += 1));
          ws.on('close', (code) => resolve(code));
          ws.pause();
          const payload = Buffer.alloc(125, 7);
          for (let i = 0; i < sent; i += 1) {
            ws.ping(payload);
            if (i % 2_000 === 0) await new Promise((r) => setTimeout(r, 1));
          }
          await new Promise((r) => setTimeout(r, 300));
          ws.resume();
        }),
      ).then((url) => openRelaySocket(url, {}, recorder().events));
    });
    expect(await closedWith).toBe(1008);
    expect(pongs).toBeLessThan(sent / 4);
  }, 20_000);

  it('reports a failed connection as a close', async () => {
    const r = recorder();
    openRelaySocket('ws://127.0.0.1:1/v1/relay/link', {}, r.events);
    await r.ended;
    expect(r.log).toEqual(['close 1006']);
  });
});
