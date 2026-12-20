// @vitest-environment node
/**
 * While rfb2's client is busy with something other than reading (inflating zlib data, waiting for a
 * login), a VNC server can keep sending. The patched client stops reading the socket past a few MB,
 * so what the server sends then waits in the network instead of in the main process's memory.
 */
import crypto from 'node:crypto';
import { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RfbClient } from 'rfb2';

const MB = 1024 * 1024;
const sockets: Duplex[] = [];

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy();
});

/** A connection whose server side this test writes to by hand. */
function serverSide(): Duplex {
  const socket = new Duplex({
    read() {},
    write(_chunk, _encoding, done) {
      done();
    },
  });
  sockets.push(socket);
  return socket;
}

describe('rfb2 reads no more than it can use', () => {
  it('stops reading the socket while it is not reading, and reads again when it needs data', async () => {
    const socket = serverSide();
    let giveCredentials: ((credentials: { password: string }) => void) | undefined;
    const client = new RfbClient({
      stream: socket,
      security: [2],
      timeout: 10_000,
      credentials: () => new Promise((resolve) => (giveCredentials = resolve)),
    });
    client.on('error', () => undefined);
    socket.push(Buffer.from('RFB 003.008\n', 'latin1'));
    socket.push(Buffer.from([1, 2]));
    socket.push(crypto.randomBytes(16));
    await vi.waitFor(() => expect(giveCredentials).toBeDefined());

    // The client is waiting for the login, with no read open; the server sends 16 MB anyway.
    for (let i = 0; i < 256; i++) socket.push(Buffer.alloc(64 * 1024));
    await new Promise((resolve) => setImmediate(resolve));

    expect(socket.isPaused()).toBe(true);
    expect(socket.readableLength).toBeGreaterThan(10 * MB);

    // Once the login is answered the client reads on (the zeros make it fail later; that is fine).
    const held = socket.readableLength;
    giveCredentials!({ password: 'pw' });
    await vi.waitFor(() => expect(socket.destroyed || socket.readableLength < held).toBe(true));
  });
});
