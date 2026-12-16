// @vitest-environment node
/**
 * SSH key exchange with finite-field Diffie-Hellman, as patched into ssh2 (patches/ssh2+1.17.0.patch):
 * the math is BigInt over fixed RFC 3526 groups, or over a server-chosen group once it is proven a
 * safe prime off the main thread. Electron's own DiffieHellman checks every prime it is given, for
 * seconds, in the main process. Plain Node does not, so Node's own DiffieHellman is the reference here.
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, Server, type AlgorithmList, type Connection, type KexAlgorithm } from 'ssh2';
import { SSH_KEX_ORDER } from '../client.js';

interface DH {
  generateKeys(): Buffer;
  computeSecret(other: Buffer): Buffer;
  getPrime(): Buffer;
  getGenerator(): Buffer;
}
interface PatchedDH {
  createGroupDH(name: string): DH | null;
  createGexDH(prime: Buffer, generator: Buffer): DH;
  checkGexGroup(prime: Buffer, generator: Buffer, minBits: number, maxBits: number, callback: (problem: string | null) => void): void;
  GROUPS: Record<string, { privateBits: number }>;
}

const require = createRequire(import.meta.url);
const ssh2Dh = require('ssh2/lib/protocol/dh.js') as PatchedDH;

const GROUPS = ['modp14', 'modp15', 'modp16', 'modp17', 'modp18'] as const;
const big = (b: Buffer): bigint => BigInt(`0x${b.toString('hex') || '0'}`);
const bytes = (n: bigint, size: number): Buffer => Buffer.from(n.toString(16).padStart(size * 2, '0'), 'hex');
const bitLength = (b: Buffer): number => big(b).toString(2).length;

describe('the fixed groups match Node’s own Diffie-Hellman', () => {
  it.each(GROUPS)('%s: the same prime and generator', (name) => {
    const ours = ssh2Dh.createGroupDH(name)!;
    const node = crypto.getDiffieHellman(name);
    expect(ours.getPrime().equals(node.getPrime())).toBe(true);
    expect(ours.getGenerator().equals(node.getGenerator())).toBe(true);
  });

  it.each(GROUPS)('%s: each side computes the same shared secret from the other’s public key', (name) => {
    for (let i = 0; i < 3; i++) {
      const ours = ssh2Dh.createGroupDH(name)!;
      const node = crypto.createDiffieHellmanGroup(name);
      node.generateKeys();
      const secret = ours.computeSecret(node.getPublicKey());
      expect(secret.equals(node.computeSecret(ours.generateKeys()))).toBe(true);
      expect(secret).toHaveLength(node.getPrime().length);
    }
  });

  // OpenSSL 3 sizes the private key by the group's strength; ours uses the same sizes.
  it.each(GROUPS)('%s: private keys the size OpenSSL gives them', (name) => {
    const longest = Math.max(...Array.from({ length: 16 }, () => {
      const node = crypto.createDiffieHellmanGroup(name);
      node.generateKeys();
      return bitLength(node.getPrivateKey());
    }));
    expect(longest).toBeLessThanOrEqual(ssh2Dh.GROUPS[name]!.privateBits);
    expect(longest).toBeGreaterThan(ssh2Dh.GROUPS[name]!.privateBits - 8);
  });

  // OpenSSL 3 refuses 0, 1, p - 1 and above, and anything outside the subgroup of order (p - 1) / 2:
  // the numbers that are not squares mod p, such as p - 2 for every one of these primes.
  it.each(GROUPS)('%s: refuses exactly the public keys Node refuses', (name) => {
    const prime = crypto.getDiffieHellman(name).getPrime();
    const p = big(prime);
    const refusedBy = (computeSecret: (y: Buffer) => Buffer) =>
      [0n, 1n, 2n, 3n, 5n, 7n, 11n, 13n, p - 2n, p - 1n, p, p + 1n].filter((y) => {
        try {
          computeSecret(bytes(y, prime.length + 1));
          return false;
        } catch {
          return true;
        }
      });
    const node = crypto.createDiffieHellmanGroup(name);
    node.generateKeys();
    const ours = ssh2Dh.createGroupDH(name)!;

    expect(refusedBy((y) => ours.computeSecret(y))).toEqual(refusedBy((y) => node.computeSecret(y)));
    expect(refusedBy((y) => ours.computeSecret(y))).toEqual(expect.arrayContaining([0n, 1n, p - 2n, p - 1n, p, p + 1n]));
    expect(refusedBy((y) => ours.computeSecret(y))).not.toContain(2n);
  });

  it('a server-chosen group computes the same shared secret as Node', () => {
    const prime = crypto.getDiffieHellman('modp15').getPrime();
    const ours = ssh2Dh.createGexDH(prime, Buffer.from([5]));
    const node = crypto.createDiffieHellman(prime, Buffer.from([5]));
    node.generateKeys();
    expect(ours.computeSecret(node.getPublicKey()).equals(node.computeSecret(ours.generateKeys()))).toBe(true);
  });
});

describe('a group the server chooses (group exchange) is checked before use', () => {
  const check = (prime: Buffer, generator: Buffer | number, minBits = 2048, maxBits = 8192) =>
    new Promise<string | null>((resolve) =>
      ssh2Dh.checkGexGroup(prime, typeof generator === 'number' ? Buffer.from([generator]) : generator, minBits, maxBits, resolve),
    );
  const safe = crypto.getDiffieHellman('modp14').getPrime();

  it('accepts a safe prime of a size asked for', async () => {
    expect(await check(safe, 2)).toBeNull();
    expect(await check(safe, 5)).toBeNull();
  });

  it('refuses a number that is not prime', async () => {
    const composite = Buffer.from(safe);
    composite[composite.length - 1]! ^= 2;
    expect(await check(composite, 2)).toBe('DH GEX group is not a safe prime');
  });

  it('refuses a prime whose half is not prime', async () => {
    let prime: Buffer;
    do prime = Buffer.from(crypto.generatePrimeSync(2048));
    while (crypto.checkPrimeSync((big(prime) - 1n) >> 1n));
    expect(await check(prime, 2)).toBe('DH GEX group is not a safe prime');
  });

  it('refuses a group smaller or larger than asked for', async () => {
    const small = crypto.createDiffieHellman(1024).getPrime();
    expect(await check(small, 2)).toBe('DH GEX group of 1024 bits is outside the 2048 to 8192 asked for');
    expect(await check(safe, 2, 2048, 2047)).toBe('DH GEX group of 2048 bits is outside the 2048 to 2047 asked for');
  });

  it('refuses a generator of 1 or p - 1', async () => {
    expect(await check(safe, 1)).toBe('DH GEX group is invalid');
    expect(await check(safe, bytes(big(safe) - 1n, safe.length))).toBe('DH GEX group is invalid');
  });

  // The default round count is sized for random candidates (a few rounds under Electron's BoringSSL);
  // a number the server picked needs the count for adversarial input.
  it('tests both numbers with 64 Miller-Rabin rounds', async () => {
    const path = require.resolve('ssh2/lib/protocol/dh.js');
    const loaded = require.cache[path];
    const checkPrime = vi.spyOn(crypto, 'checkPrime');
    try {
      delete require.cache[path];
      const fresh = require(path) as PatchedDH;
      const problem = await new Promise((resolve) => fresh.checkGexGroup(safe, Buffer.from([2]), 2048, 8192, resolve));
      expect(problem).toBeNull();
      expect(checkPrime).toHaveBeenCalledTimes(2);
      for (const call of checkPrime.mock.calls) expect(call[1]).toEqual({ checks: 64 });
    } finally {
      checkPrime.mockRestore();
      require.cache[path] = loaded;
    }
  });
});

describe('ssh2 logs in and rekeys over each fixed group', () => {
  const ends: (() => void)[] = [];
  afterEach(() => {
    for (const end of ends.splice(0)) end();
  });

  const hostKey = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'sec1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;

  async function serve(kex: KexAlgorithm[]): Promise<number> {
    const server = new Server({ hostKeys: [hostKey], algorithms: { kex } }, (connection: Connection) => {
      connection.on('error', () => undefined);
      connection.on('authentication', (ctx) => ctx.accept());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    ends.push(() => server.close());
    return (server.address() as { port: number }).port;
  }

  function connect(port: number, kex: AlgorithmList<KexAlgorithm>): Promise<{ client: Client; kex: string }> {
    return new Promise((resolve, reject) => {
      const client = new Client();
      ends.push(() => client.end());
      let negotiated = '';
      client.once('handshake', (n) => (negotiated = n.kex));
      client.once('ready', () => resolve({ client, kex: negotiated }));
      client.once('error', reject);
      client.connect({ host: '127.0.0.1', port, username: 'test', algorithms: { kex }, hostVerifier: () => true });
    });
  }

  it.each<KexAlgorithm>(['diffie-hellman-group14-sha256', 'diffie-hellman-group16-sha512', 'diffie-hellman-group18-sha512'])('%s', async (kex) => {
    const { client, kex: used } = await connect(await serve([kex]), [kex]);
    expect(used).toBe(kex);

    const rekeyed = new Promise((resolve) => client.once('handshake', resolve));
    (client as unknown as { _protocol: { rekey(): void } })._protocol.rekey();
    expect(await rekeyed).toMatchObject({ kex });
  });

  it('Conduit’s order picks a strong fixed group over group exchange when the server offers both', async () => {
    const port = await serve(['diffie-hellman-group-exchange-sha256', 'diffie-hellman-group16-sha512']);
    expect((await connect(port, SSH_KEX_ORDER)).kex).toBe('diffie-hellman-group16-sha512');
  });

  it('Conduit’s order picks the 4096-bit group over the 2048-bit one when the server offers both', async () => {
    const port = await serve(['diffie-hellman-group14-sha256', 'diffie-hellman-group16-sha512']);
    expect((await connect(port, SSH_KEX_ORDER)).kex).toBe('diffie-hellman-group16-sha512');
  });
});

describe('the key exchange methods Conduit offers', () => {
  /** The kex name-list from the client's first KEXINIT. */
  function offeredKex(kex: AlgorithmList<KexAlgorithm>): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        socket.write('SSH-2.0-OpenSSH_9.6\r\n');
        let received = Buffer.alloc(0);
        socket.on('data', (data: Buffer) => {
          received = Buffer.concat([received, data]);
          const ident = received.indexOf('\r\n');
          if (ident < 0) return;
          const packet = received.subarray(ident + 2);
          if (packet.length < 4 || packet.length < 4 + packet.readUInt32BE(0)) return;
          // length, padding length, message type, 16-byte cookie, then the kex name-list
          const listLength = packet.readUInt32BE(22);
          resolve(packet.subarray(26, 26 + listLength).toString().split(','));
          socket.destroy();
          server.close();
        });
      });
      server.listen(0, '127.0.0.1', () => {
        const client = new Client();
        client.on('error', () => undefined);
        client.connect({
          host: '127.0.0.1',
          port: (server.address() as { port: number }).port,
          username: 'test',
          algorithms: { kex },
          hostVerifier: () => true,
        });
      });
      server.on('error', reject);
    });
  }

  const FINITE_FIELD = /^diffie-hellman-/;

  // Curves first; then the fixed groups of 3072 bits and more (4096 first: ample, and cheap next
  // to 8192); then group exchange, whose group is at least 2048 bits and sized to the cipher, but
  // must be proven a safe prime first; the 2048-bit group last.
  it('puts the curves first and the finite-field groups strongest first', async () => {
    const offered = await offeredKex(SSH_KEX_ORDER);
    expect(offered.filter((name) => FINITE_FIELD.test(name))).toEqual([
      'diffie-hellman-group16-sha512',
      'diffie-hellman-group18-sha512',
      'diffie-hellman-group17-sha512',
      'diffie-hellman-group15-sha512',
      'diffie-hellman-group-exchange-sha256',
      'diffie-hellman-group14-sha256',
    ]);
    const curve = (name: string) => name.startsWith('curve25519-') || name.startsWith('ecdh-');
    const firstFiniteField = offered.findIndex((name) => FINITE_FIELD.test(name));
    expect(offered.slice(0, firstFiniteField).length).toBeGreaterThan(0);
    expect(offered.slice(0, firstFiniteField).every(curve)).toBe(true);
    expect(offered.slice(firstFiniteField).some(curve)).toBe(false);
  });

  it('offers what ssh2 offers by default, strict key exchange included, and nothing more', async () => {
    const offered = await offeredKex(SSH_KEX_ORDER);
    expect([...offered].sort()).toEqual([...(await offeredKex({ remove: [], append: [], prepend: [] }))].sort());
    expect(offered).toContain('kex-strict-c-v00@openssh.com');
    expect(offered.some((name) => name.endsWith('-sha1'))).toBe(false);
  });
});
