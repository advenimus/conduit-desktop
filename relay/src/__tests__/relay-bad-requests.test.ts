// @vitest-environment node
import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { setUp } from './relay-fixture.ts';

/** Sends a raw HTTP request line and returns the status the relay answers with. */
function rawStatus(port: number, requestLine: string, headers = 'Connection: close'): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`${requestLine}\r\nHost: relay.test\r\n${headers}\r\n\r\n`));
    let head = '';
    socket.on('data', (c) => (head += c.toString()));
    socket.on('end', () => resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(head)?.[1] ?? 0)));
    socket.on('error', reject);
  });
}

describe('the relay stays up whatever one request carries', () => {
  it('answers a request whose target is not a URL with 400 and keeps serving', async () => {
    const { relay, http } = await setUp();
    expect(await rawStatus(relay.port, 'GET // HTTP/1.1')).toBe(400);
    expect(await rawStatus(relay.port, 'GET //[ HTTP/1.1')).toBe(400);
    expect((await fetch(`${http}/health`)).status).toBe(200);
  });

  it('refuses an upgrade whose target is not a URL and keeps serving', async () => {
    const { relay, http } = await setUp();
    const status = await rawStatus(
      relay.port,
      'GET // HTTP/1.1',
      'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    );
    expect(status).toBe(404);
    expect((await fetch(`${http}/health`)).status).toBe(200);
  });
});
