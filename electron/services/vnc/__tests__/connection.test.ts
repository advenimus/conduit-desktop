// @vitest-environment node
/**
 * A VNC connection in the main process: it logs in, keeps the current picture of the remote
 * screen with no view open, and says when the server ends it.
 */
import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeVncServer, MACOS_ARD_PRIME, type FakeVncServerOptions, type Rgb } from './fake-vnc-server.js';
import { VncConnection } from '../connection.js';
import type { VncConfig } from '../login.js';

const servers: FakeVncServer[] = [];
const connections: VncConnection[] = [];

afterEach(async () => {
  await Promise.all(connections.splice(0).map((c) => c.close()));
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function serve(options: FakeVncServerOptions): Promise<FakeVncServer> {
  const server = await FakeVncServer.start(options);
  servers.push(server);
  return server;
}

async function open(server: FakeVncServer, login: Omit<VncConfig, 'host' | 'port'> = {}, onEnded: (message: string) => void = () => {}) {
  const connection = await VncConnection.open({ host: '127.0.0.1', port: server.port, ...login }, onEnded);
  connections.push(connection);
  return connection;
}

/** The longest the event loop went without running a timer while `work` ran. */
async function longestBlock(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 1);
  try {
    await work();
  } finally {
    clearInterval(tick);
  }
  return longest;
}

/** The colour of the top-left pixel, once there is a picture. */
async function pictureColour(connection: VncConnection): Promise<Rgb> {
  let colour: Rgb | null = null;
  await vi.waitFor(() => {
    const frame = connection.frame();
    expect(frame).not.toBeNull();
    colour = [frame!.rgba[0]!, frame!.rgba[1]!, frame!.rgba[2]!];
  });
  return colour!;
}

describe('VNC connection in the main process', () => {
  it('waits for the first picture, and gives up after the limit when none comes', async () => {
    const server = await serve({ offers: [1] });
    const connection = await open(server);

    expect(await connection.picture(5_000)).toMatchObject({ width: 4, height: 3 });

    const silent = await serve({ offers: [1], noPixels: true });
    const blank = await open(silent);
    expect(await blank.picture(100)).toBeNull();
  });

  it('logs in to a server that needs no login and keeps a picture of its screen with no view', async () => {
    const server = await serve({ offers: [1] });

    const connection = await open(server);

    expect(await pictureColour(connection)).toEqual([0x33, 0x66, 0x99]);
    expect(connection.frame()).toMatchObject({ width: 4, height: 3 });
    expect(server.shared).toEqual([true]);
  });

  const USER = { username: 'ana', password: 'pässwörd-1' };
  const PASSWORD = { password: 'secret12' };
  it.each([
    ['a VNC password', 2, PASSWORD, {}],
    ['Apple Remote Desktop (macOS Screen Sharing)', 30, USER, {}],
    ['RSA-AES 256 with a password', 129, PASSWORD, {}],
    ['RSA-AES with a password', 5, PASSWORD, {}],
    ['RSA-AES 256, handshake only', 130, PASSWORD, {}],
    ['RSA-AES, handshake only', 6, PASSWORD, {}],
    ['RSA-AES with a username and password', 129, USER, { rsaAesCredentials: 1 as const }],
    ['MS Logon II (UltraVNC)', 113, USER, {}],
    ['Tight with a VNC password', 16, PASSWORD, {}],
  ])('logs in with %s and gets a picture', async (_name, type, login, extra) => {
    const server = await serve({ offers: [type], ...login, ...extra });

    const connection = await open(server, login);

    expect(server.chosen).toEqual([type]);
    expect(server.logins).toEqual([expect.objectContaining({ type, ok: true })]);
    expect(await pictureColour(connection)).toEqual([0x33, 0x66, 0x99]);
  });
});

describe('an Apple Remote Desktop login (macOS Screen Sharing)', () => {
  const USER = { username: 'ana', password: 'pw' };

  // Checking a server-chosen 4096-bit prime took seconds of blocking work in the main process.
  it('logs in to current macOS (its 4096-bit group) without holding up the main process', async () => {
    const server = await serve({ offers: [30], ...USER });

    const block = await longestBlock(() => open(server, USER));

    expect(server.logins).toEqual([expect.objectContaining({ type: 30, ok: true })]);
    expect(block).toBeLessThan(500);
  });

  const nodePrime = (name: string) => BigInt(`0x${crypto.getDiffieHellman(name).getPrime('hex')}`);

  // The RFC 2409 and RFC 3526 groups of 1024 bits and more, as Node has them: known safe primes,
  // used without a test. Old macOS sends the 1024-bit one.
  it.each(['modp2', 'modp5', 'modp14', 'modp15', 'modp16', 'modp17', 'modp18'])(
    'logs in over the standard group %s without testing the prime',
    async (name) => {
      const checkPrime = vi.spyOn(crypto, 'checkPrime');
      try {
        const server = await serve({ offers: [30], ...USER, ardPrime: nodePrime(name) });
        await open(server, USER);
        expect(server.logins).toEqual([expect.objectContaining({ type: 30, ok: true })]);
        expect(checkPrime).not.toHaveBeenCalled();
      } finally {
        checkPrime.mockRestore();
      }
    },
  );

  // The server picks the prime, so it gets the round count for adversarial input, not the default
  // sized for random candidates (a few rounds under Electron's BoringSSL).
  it.each([1024, 2048])(
    'logs in over another %i-bit prime once it passes 64 Miller-Rabin rounds, run off the main thread',
    async (bits) => {
      const ardPrime = await new Promise<bigint>((resolve, reject) =>
        crypto.generatePrime(bits, { bigint: true }, (err, prime) => (err ? reject(err) : resolve(prime))),
      );
      const checkPrime = vi.spyOn(crypto, 'checkPrime');
      try {
        const server = await serve({ offers: [30], ...USER, ardPrime });
        const block = await longestBlock(() => open(server, USER));
        expect(server.logins).toEqual([expect.objectContaining({ type: 30, ok: true })]);
        expect(checkPrime).toHaveBeenCalledTimes(1);
        expect(checkPrime).toHaveBeenCalledWith(ardPrime, { checks: 64 }, expect.any(Function));
        expect(block).toBeLessThan(500);
      } finally {
        checkPrime.mockRestore();
      }
    },
  );

  const tooWeak = (bits: number) =>
    `ARD: the server's login is too weak to use safely (a ${bits}-bit Diffie-Hellman group)`;

  it.each([
    ['a composite number', nodePrime('modp2') * nodePrime('modp2'), 'ARD: the Diffie-Hellman prime is not prime'],
    ['an even number', nodePrime('modp14') + 1n, 'ARD: the Diffie-Hellman prime is not prime'],
    // Someone only listening can solve these and read the password.
    ['the 768-bit RFC 2409 group', nodePrime('modp1'), tooWeak(768)],
    ['a prime under 1024 bits', crypto.generatePrimeSync(1016, { bigint: true }), tooWeak(1016)],
    ['a prime under 512 bits', crypto.generatePrimeSync(384, { bigint: true }), tooWeak(384)],
  ])('refuses %s and sends nothing', async (_name, ardPrime, reason) => {
    const server = await serve({ offers: [30], ...USER, ardPrime });

    const message = await open(server, USER).then(() => 'logged in', (e: Error) => e.message);

    expect(message).toBe(`The VNC connection failed: ${reason}`);
    expect(server.logins).toEqual([]);
  });

  it.each([
    ['1', () => 1n],
    ['the prime less one', (p: bigint) => p - 1n],
  ])('refuses a server key of %s, which would make the shared secret guessable', async (_name, ardServerKey) => {
    const server = await serve({ offers: [30], ...USER, ardServerKey });

    const message = await open(server, USER).then(() => 'logged in', (e: Error) => e.message);

    expect(message).toMatch(/^The VNC connection failed: .*ARD/);
    expect(server.logins).toEqual([]);
  });
});

describe('a VNC connection keeps its picture current', () => {
  it('follows changes on the remote screen', async () => {
    const server = await serve({ offers: [1] });
    const connection = await open(server);
    await pictureColour(connection);

    server.paint([0x10, 0x20, 0x30]);

    await vi.waitFor(() => expect(connection.frame()!.rgba.subarray(0, 3)).toEqual(Buffer.from([0x10, 0x20, 0x30])));
  });

  it('a full-size screen, redrawn whole for every request, stays connected', async () => {
    const server = await serve({ offers: [1], width: 1440, height: 900 });
    const ended: string[] = [];
    const connection = await open(server, {}, (message) => ended.push(message));
    await pictureColour(connection);

    for (const colour of [[1, 2, 3], [4, 5, 6], [7, 8, 9]] as const) {
      server.paint(colour);
      await vi.waitFor(() => expect(connection.frame()!.rgba.subarray(0, 3)).toEqual(Buffer.from(colour)), { timeout: 5_000 });
    }
    expect(ended).toEqual([]);
  });

  it('asks for at most about 30 updates a second while the screen keeps changing', async () => {
    const server = await serve({ offers: [1] });
    const connection = await open(server);
    await pictureColour(connection);
    const before = server.requests.length;

    const painting = setInterval(() => server.paint([Math.random() * 255, 0, 0]), 1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    clearInterval(painting);

    const asked = server.requests.length - before;
    expect(asked).toBeGreaterThan(2);
    expect(asked).toBeLessThanOrEqual(12);
  });

  // A request in flight per answer: updates nobody asked for must not each start another request.
  it('keeps one request in flight however many updates the server sends unasked', async () => {
    const server = await serve({ offers: [1], noPixels: true });
    const connection = await open(server);
    await vi.waitFor(() => expect(server.requests).toEqual([false, true]));
    let updates = 0;
    connection.client.on('update', () => updates++);

    server.sendToAll(Buffer.alloc(4 * 200));
    await vi.waitFor(() => expect(updates).toBe(200));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(server.requests.length).toBeLessThanOrEqual(3);
  });
});

describe('a VNC connection ends', () => {
  it('when the server goes away, once, saying so', async () => {
    const server = await serve({ offers: [1] });
    const ended: string[] = [];
    const connection = await open(server, {}, (message) => ended.push(message));
    await pictureColour(connection);

    server.dropAll();

    await vi.waitFor(() => expect(ended).toEqual(['The VNC server closed the connection.']));
    expect(connection.frame()).not.toBeNull();
  });

  it('when the server sends something it should not, saying what went wrong', async () => {
    const server = await serve({ offers: [1] });
    const ended: string[] = [];
    const connection = await open(server, {}, (message) => ended.push(message));
    await pictureColour(connection);

    server.sendToAll(Buffer.from([0x63]));

    await vi.waitFor(() => expect(ended).toHaveLength(1));
    expect(ended[0]).toMatch(/^The VNC connection failed: /);
  });

  it('when the server resizes the screen past the size Conduit accepts, saying so, before making room for it', async () => {
    const server = await serve({ offers: [1] });
    const ended: string[] = [];
    const connection = await open(server, {}, (message) => ended.push(message));
    await pictureColour(connection);

    const resize = Buffer.alloc(16);
    resize.writeUInt16BE(1, 2);
    resize.writeUInt16BE(16_384, 8);
    resize.writeUInt16BE(16_384, 10);
    resize.writeInt32BE(-223, 12);
    server.sendToAll(resize);

    await vi.waitFor(() => expect(ended).toEqual(['The VNC connection failed: a 16384×16384 screen is larger than the 67108864 pixels this client accepts']));
    expect(connection.frame()).toMatchObject({ width: 4, height: 3 });
  });

  // Each CopyRect is 16 bytes on the wire and a whole-screen copy in the main process.
  it('when the server sends far more of the screen than Conduit asked for, before it holds up the main process', async () => {
    const server = await serve({ offers: [1], width: 1920, height: 1080, noPixels: true });
    const ended: string[] = [];
    await open(server, {}, (message) => ended.push(message));
    const copies = 3_000;
    const update = Buffer.alloc(4 + copies * 16);
    update.writeUInt16BE(copies, 2);
    for (let i = 0; i < copies; i++) {
      update.writeUInt16BE(1920, 4 + i * 16 + 4);
      update.writeUInt16BE(1079, 4 + i * 16 + 6);
      update.writeInt32BE(1, 4 + i * 16 + 8);
      update.writeUInt16BE(1, 4 + i * 16 + 14);
    }

    const block = await longestBlock(async () => {
      server.sendToAll(update);
      await vi.waitFor(() => expect(ended).toHaveLength(1));
    });

    expect(ended).toEqual(['The VNC connection failed: the server sent more than 4 screens of updates for one request']);
    expect(block).toBeLessThan(500);
  });

  it('not when Conduit closes it', async () => {
    const server = await serve({ offers: [1] });
    const ended: string[] = [];
    const connection = await open(server, {}, (message) => ended.push(message));

    await connection.close();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ended).toEqual([]);
    await vi.waitFor(() => expect(server.connections).toBe(0));
  });
});

describe('a VNC login that fails says why in plain words', () => {
  async function failure(options: FakeVncServerOptions, login: Omit<VncConfig, 'host' | 'port'>): Promise<string> {
    const server = await serve(options);
    return open(server, login).then(() => 'logged in', (e: Error) => e.message);
  }

  it('a wrong password, with a login type that sends only the password', async () => {
    expect(await failure({ offers: [2], password: 'right' }, { password: 'wrong' })).toBe(
      'The VNC server did not accept the login. Check the password.',
    );
    expect(await failure({ offers: [129], password: 'right' }, { username: 'ana', password: 'wrong' })).toBe(
      'The VNC server did not accept the login. Check the password.',
    );
  });

  it('a wrong password, with a login type that sends the username too', async () => {
    expect(await failure({ offers: [30], username: 'ana', password: 'right' }, { username: 'ana', password: 'wrong' })).toBe(
      'The VNC server did not accept the login. Check the username and password.',
    );
    expect(await failure({ offers: [129], password: 'right', rsaAesCredentials: 1 }, { username: 'ana', password: 'wrong' })).toBe(
      'The VNC server did not accept the login. Check the username and password.',
    );
  });

  it('a server that wants a password when the entry has none', async () => {
    expect(await failure({ offers: [2], password: 'right' }, { password: '' })).toBe(
      "This VNC server needs a password. Add it to the entry's credential.",
    );
  });

  it('a server that wants a username when the entry has none', async () => {
    expect(await failure({ offers: [129], password: 'pw', rsaAesCredentials: 1 }, { password: 'pw' })).toBe(
      "This VNC server needs a username and password. Add both to the entry's credential.",
    );
  });

  it.each([
    ['Apple Remote Desktop only (a Mac with VNC passwords off)', 30],
    ['MS Logon II only', 113],
  ])('a server with %s when the entry has no username', async (_name, type) => {
    const server = await serve({ offers: [type], username: 'ana', password: 'pw' });
    const message = await open(server, { password: 'pw' }).then(() => 'logged in', (e: Error) => e.message);
    expect(message).toBe("This VNC server needs a username and password. Add both to the entry's credential.");
    expect(server.logins).toEqual([]);
  });

  it('a server that offers only logins Conduit does not use (anonymous TLS, clear text)', async () => {
    const server = await serve({ offers: [19] });
    const message = await open(server, { password: 'pw' }).then(() => 'logged in', (e: Error) => e.message);
    expect(message).toBe('This VNC server offers no login method Conduit supports.');
    expect(server.chosen).toEqual([]);
  });

  // A 20-byte ServerInit could otherwise have the main process allocate gigabytes for the screen.
  it('a server that claims a screen larger than Conduit accepts', async () => {
    expect(await failure({ offers: [1], width: 8_193, height: 8_192, noPixels: true }, {})).toBe(
      'The VNC connection failed: a 8193×8192 screen is larger than the 67108864 pixels this client accepts',
    );
    const atLimit = await serve({ offers: [1], width: 8_192, height: 8_192, noPixels: true });
    expect((await open(atLimit)).width).toBe(8_192);
  });

  it('a server that blocks logins after too many failed tries', async () => {
    expect(await failure({ offers: [2], refuse: 'Too many security failures' }, { password: 'pw' })).toBe(
      'The VNC server is refusing logins for now after too many failed tries. Wait a moment and try again.',
    );
  });

  it('a server that refuses the connection says its reason', async () => {
    expect(await failure({ offers: [2], refuse: 'No more viewers' }, { password: 'pw' })).toBe(
      'The VNC server refused the connection: No more viewers',
    );
  });

  it('nothing listening at the address', async () => {
    const server = await serve({ offers: [1] });
    const port = server.port;
    await server.close();
    servers.splice(servers.indexOf(server), 1);
    const message = await VncConnection.open({ host: '127.0.0.1', port }, () => {}).then(() => 'logged in', (e: Error) => e.message);
    expect(message).toBe(`Could not reach the VNC server at 127.0.0.1:${port}.`);
  });

  it('a server that never answers', async () => {
    const silent = (await import('node:net')).createServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const port = (silent.address() as { port: number }).port;
    try {
      const message = await VncConnection.open({ host: '127.0.0.1', port }, () => {}, { timeoutMs: 200 }).then(() => 'logged in', (e: Error) => e.message);
      expect(message).toBe(`The VNC server at 127.0.0.1:${port} did not answer in time.`);
    } finally {
      silent.close();
    }
  });
});
