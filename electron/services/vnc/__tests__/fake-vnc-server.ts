/**
 * A small VNC server for tests, on 127.0.0.1. It offers the login types it is given and checks
 * the credentials for None, VNC password, Apple Remote Desktop, MS Logon II, the RSA-AES family and
 * Tight. After login it paints a one-colour screen; like TigerVNC, it answers the first full update
 * request with only the screen size and sends pixels after the next incremental request.
 */
import crypto from 'node:crypto';
import net from 'node:net';
import { Des, vncAuthResponse } from 'rfb2';

const T = { None: 1, VNC: 2, RA2: 5, RA2ne: 6, Tight: 16, ARD: 30, MSLogonII: 113, RA2_256: 129, RA2ne_256: 130 } as const;
const RSA_AES: ReadonlySet<number> = new Set([T.RA2, T.RA2ne, T.RA2_256, T.RA2ne_256]);
const DESKTOP_SIZE = -223;

export interface FakeVncServerOptions {
  /** The login types offered, in the server's order. */
  offers: readonly number[];
  username?: string;
  password?: string;
  width?: number;
  height?: number;
  /** RSA-AES: 1 asks for a username and password, 2 for a password only (default 2). */
  rsaAesCredentials?: 1 | 2;
  /** Never send pixels, only the screen size. */
  noPixels?: boolean;
  /** Refuse every connection with this reason before offering anything. */
  refuse?: string;
  /** Apple Remote Desktop: the prime sent (default the group macOS uses) and the server's public key. */
  ardPrime?: bigint;
  ardServerKey?: (prime: bigint) => bigint;
}

export interface FakeLogin {
  type: number;
  username?: string;
  password?: string;
  ok: boolean;
}

export type Rgb = readonly [number, number, number];

export interface FakeKey {
  keysym: number;
  down: boolean;
}

export interface FakePointer {
  x: number;
  y: number;
  mask: number;
}

// ── AES-EAX for RSA-AES, written from the EAX paper rather than taken from the client ──

const BLOCK = 16;

function aesBlock(key: Buffer, block: Buffer): Buffer {
  const c = crypto.createCipheriv(`aes-${key.length * 8}-ecb`, key, null);
  c.setAutoPadding(false);
  return c.update(block);
}

function double(b: Buffer): Buffer {
  const out = Buffer.alloc(BLOCK);
  for (let i = 0; i < BLOCK; i++) out[i] = ((b[i]! << 1) | ((b[i + 1] ?? 0) >> 7)) & 0xff;
  if (b[0]! & 0x80) out[BLOCK - 1]! ^= 0x87;
  return out;
}

class Eax {
  private readonly k1: Buffer;
  private readonly k2: Buffer;
  constructor(private readonly key: Buffer) {
    this.k1 = double(aesBlock(key, Buffer.alloc(BLOCK)));
    this.k2 = double(this.k1);
  }

  private omac(t: number, data: Buffer): Buffer {
    const msg = Buffer.concat([Buffer.alloc(BLOCK - 1), Buffer.from([t]), data]);
    const whole = msg.length % BLOCK === 0;
    const padded = whole ? msg : Buffer.concat([msg, Buffer.from([0x80]), Buffer.alloc(BLOCK - 1 - (msg.length % BLOCK))]);
    let mac: Buffer = Buffer.alloc(BLOCK);
    for (let o = 0; o < padded.length; o += BLOCK) {
      const block = Buffer.from(padded.subarray(o, o + BLOCK));
      if (o + BLOCK === padded.length) for (let i = 0; i < BLOCK; i++) block[i]! ^= (whole ? this.k1 : this.k2)[i]!;
      for (let i = 0; i < BLOCK; i++) block[i]! ^= mac[i]!;
      mac = aesBlock(this.key, block);
    }
    return mac;
  }

  private ctr(iv: Buffer, data: Buffer): Buffer {
    const c = crypto.createCipheriv(`aes-${this.key.length * 8}-ctr`, this.key, iv);
    return Buffer.concat([c.update(data), c.final()]);
  }

  private tag(nonce: Buffer, header: Buffer, ciphertext: Buffer): { n: Buffer; tag: Buffer } {
    const n = this.omac(0, nonce);
    const h = this.omac(1, header);
    const c = this.omac(2, ciphertext);
    return { n, tag: Buffer.from(c.map((byte, i) => byte ^ n[i]! ^ h[i]!)) };
  }

  seal(nonce: Buffer, header: Buffer, plain: Buffer): Buffer {
    const n = this.omac(0, nonce);
    const ciphertext = this.ctr(n, plain);
    return Buffer.concat([ciphertext, this.tag(nonce, header, ciphertext).tag]);
  }

  open(nonce: Buffer, header: Buffer, ciphertext: Buffer, tag: Buffer): Buffer {
    const expected = this.tag(nonce, header, ciphertext);
    if (!expected.tag.equals(tag)) throw new Error('fake server: bad RSA-AES tag');
    return this.ctr(expected.n, ciphertext);
  }
}

function counterNonce(counter: number): Buffer {
  const b = Buffer.alloc(BLOCK);
  b.writeUInt32LE(counter, 0);
  return b;
}

/** RSA-AES messages: U16 length, ciphertext, 16-byte tag, with a counter nonce each way. */
class RsaAesChannel {
  private outCount = 0;
  private inCount = 0;
  private readonly out: Eax;
  private readonly in: Eax;
  constructor(outKey: Buffer, inKey: Buffer) {
    this.out = new Eax(outKey);
    this.in = new Eax(inKey);
  }

  seal(plain: Buffer): Buffer {
    const header = Buffer.alloc(2);
    header.writeUInt16BE(plain.length);
    return Buffer.concat([header, this.out.seal(counterNonce(this.outCount++), header, plain)]);
  }

  /** Opens every whole message in `raw`; returns the plaintext and the bytes left over. */
  open(raw: Buffer): { plain: Buffer; rest: Buffer } {
    const parts: Buffer[] = [];
    let rest = raw;
    while (rest.length >= 2 && rest.length >= 2 + rest.readUInt16BE(0) + BLOCK) {
      const length = rest.readUInt16BE(0);
      parts.push(this.in.open(counterNonce(this.inCount++), rest.subarray(0, 2), rest.subarray(2, 2 + length), rest.subarray(2 + length, 2 + length + BLOCK)));
      rest = rest.subarray(2 + length + BLOCK);
    }
    return { plain: Buffer.concat(parts), rest };
  }
}

// ── The byte stream of one connection ──

class Wire {
  private plain: Buffer = Buffer.alloc(0);
  private raw: Buffer = Buffer.alloc(0);
  private channel: RsaAesChannel | null = null;
  private waiter: (() => void) | null = null;
  private ended = false;

  constructor(private readonly socket: net.Socket) {
    socket.on('data', (d: Buffer) => {
      this.raw = Buffer.concat([this.raw, d]);
      this.decode();
    });
    socket.on('close', () => {
      this.ended = true;
      this.waiter?.();
    });
  }

  private decode(): void {
    if (this.channel) {
      const { plain, rest } = this.channel.open(this.raw);
      this.plain = Buffer.concat([this.plain, plain]);
      this.raw = rest;
    } else {
      this.plain = Buffer.concat([this.plain, this.raw]);
      this.raw = Buffer.alloc(0);
    }
    this.waiter?.();
  }

  /** Encrypts both ways from now on (null: back to plain bytes). */
  encrypt(channel: RsaAesChannel | null): void {
    if (channel) {
      this.raw = Buffer.concat([this.plain, this.raw]);
      this.plain = Buffer.alloc(0);
    }
    this.channel = channel;
    this.decode();
  }

  async read(n: number): Promise<Buffer> {
    while (this.plain.length < n) {
      if (this.ended) throw new Error('fake server: the client went away');
      await new Promise<void>((resolve) => (this.waiter = resolve));
      this.waiter = null;
    }
    const out = this.plain.subarray(0, n);
    this.plain = this.plain.subarray(n);
    return out;
  }

  async u8(): Promise<number> {
    return (await this.read(1))[0]!;
  }

  write(data: Buffer): void {
    if (!this.socket.destroyed) this.socket.write(this.channel ? this.channel.seal(data) : data);
  }
}

const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};
const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const cString = (b: Buffer): string => b.subarray(0, b.indexOf(0) < 0 ? b.length : b.indexOf(0)).toString('utf8');
const leftPad = (b: Buffer, size: number): Buffer => (b.length >= size ? b.subarray(b.length - size) : Buffer.concat([Buffer.alloc(size - b.length), b]));
const unsigned = (b: Buffer): Buffer => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  return b.subarray(i);
};

const reverseBits = (b: number): number => {
  let r = 0;
  for (let i = 0; i < 8; i++) r |= ((b >> i) & 1) << (7 - i);
  return r;
};

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

/** RFC 3526's 4096-bit MODP prime with generator 5: the group macOS Screen Sharing sends for ARD. */
export const MACOS_ARD_PRIME = BigInt(
  '0x' +
    'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74' +
    '020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F1437' +
    '4FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
    'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF05' +
    '98DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB' +
    '9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
    'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF695581718' +
    '3995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33' +
    'A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7' +
    'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864' +
    'D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E2' +
    '08E24FA074E5AB3143DB5BFCE0FD108E4B82D120A92108011A723C12A787E6D7' +
    '88719A10BDBA5B2699C327186AF4E23C1A946834B6150BDA2583E9CA2AD44CE8' +
    'DBBBC2DB04DE8EF92E8EFC141FBECAA6287C59474E6BC05D99B2964FA090C3A2' +
    '233BA186515BE7ED1F612970CEE2D7AFB81BDD762170481CD0069127D5B05AA9' +
    '93B4EA988D8FDDC186FFB7DC90A6C08F4DF435C934063199FFFFFFFFFFFFFFFF',
);

const bigBytes = (n: bigint, size: number): Buffer => Buffer.from(n.toString(16).padStart(size * 2, '0'), 'hex');
const bigOf = (b: Buffer): bigint => BigInt(`0x${b.toString('hex') || '0'}`);

type RsaKeyPair = { privateKey: crypto.KeyObject; publicKey: crypto.KeyObject };
let rsaKey: RsaKeyPair | null = null;
function serverRsaKey(): RsaKeyPair {
  rsaKey ??= crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  return rsaKey;
}

export class FakeVncServer {
  /** The type each client chose, in order. */
  readonly chosen: number[] = [];
  readonly logins: FakeLogin[] = [];
  /** The shared flag each client sent. */
  readonly shared: boolean[] = [];
  /** Every update request, true when incremental. */
  readonly requests: boolean[] = [];
  /** Every key event, in order. */
  readonly keys: FakeKey[] = [];
  /** Every pointer event, in order. */
  readonly pointer: FakePointer[] = [];
  /** Every clipboard text a client sent. */
  readonly clipboard: string[] = [];
  private readonly sockets = new Set<net.Socket>();
  private readonly painters = new Set<(color: Rgb) => void>();
  private readonly wires = new Set<Wire>();
  private color: Rgb = [0x33, 0x66, 0x99];

  private constructor(private readonly server: net.Server, private readonly options: FakeVncServerOptions) {}

  static async start(options: FakeVncServerOptions): Promise<FakeVncServer> {
    const server = net.createServer();
    const fake = new FakeVncServer(server, options);
    server.on('connection', (socket) => fake.serve(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get port(): number {
    return (this.server.address() as net.AddressInfo).port;
  }

  get connections(): number {
    return this.sockets.size;
  }

  /** Paints the whole screen; every client waiting for a change gets it. */
  paint(color: Rgb): void {
    this.color = color;
    for (const painter of this.painters) painter(color);
  }

  /** Sends raw bytes to every logged-in client. */
  sendToAll(data: Buffer): void {
    for (const wire of this.wires) wire.write(data);
  }

  /** The server goes away without a word. */
  dropAll(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  async close(): Promise<void> {
    this.dropAll();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private serve(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    const wire = new Wire(socket);
    this.session(wire).catch(() => socket.destroy());
  }

  private async session(wire: Wire): Promise<void> {
    wire.write(Buffer.from('RFB 003.008\n', 'latin1'));
    await wire.read(12);
    if (this.options.refuse !== undefined) {
      const reason = Buffer.from(this.options.refuse, 'utf8');
      wire.write(Buffer.concat([Buffer.from([0]), u32(reason.length), reason]));
      return;
    }
    wire.write(Buffer.from([this.options.offers.length, ...this.options.offers]));
    const type = await wire.u8();
    this.chosen.push(type);
    const login = await this.login(wire, type);
    this.logins.push(login);
    if (!login.ok) {
      const reason = Buffer.from('Authentication failed', 'utf8');
      wire.write(Buffer.concat([u32(1), u32(reason.length), reason]));
      return;
    }
    wire.write(u32(0));
    this.shared.push((await wire.u8()) !== 0);
    this.serverInit(wire, type === T.Tight);
    await this.messages(wire);
  }

  private matches(username: string | undefined, password: string | undefined): boolean {
    return (this.options.username === undefined || username === this.options.username) && password === this.options.password;
  }

  private async login(wire: Wire, type: number): Promise<FakeLogin> {
    if (type === T.None) return { type, ok: this.options.password === undefined };
    if (type === T.VNC) return this.vncPassword(wire, type);
    if (type === T.Tight) {
      // No tunnels; one login: the VNC password.
      wire.write(Buffer.concat([u32(0), u32(1), u32(T.VNC), Buffer.from('STDVVNCAUTH_', 'latin1')]));
      if ((await wire.read(4)).readInt32BE(0) !== T.VNC) throw new Error('fake server: Tight login not chosen');
      return this.vncPassword(wire, type);
    }
    if (type === T.ARD) return this.ard(wire);
    if (type === T.MSLogonII) return this.msLogonII(wire);
    if (RSA_AES.has(type)) return this.rsaAes(wire, type);
    throw new Error(`fake server: type ${type} was not offered`);
  }

  private async vncPassword(wire: Wire, type: number): Promise<FakeLogin> {
    const challenge = crypto.randomBytes(16);
    wire.write(challenge);
    const response = await wire.read(16);
    const ok = this.options.password !== undefined && response.equals(vncAuthResponse(challenge, this.options.password));
    return { type, ok };
  }

  private async ard(wire: Wire): Promise<FakeLogin> {
    const p = this.options.ardPrime ?? MACOS_ARD_PRIME;
    const g = 5n;
    const size = Math.ceil(p.toString(16).length / 2);
    const priv = bigOf(crypto.randomBytes(64));
    const pub = this.options.ardServerKey?.(p) ?? modPow(g, priv, p);
    wire.write(Buffer.concat([u16(Number(g)), u16(size), bigBytes(p, size), bigBytes(pub, size)]));
    const reply = await wire.read(128 + size);
    const secret = bigBytes(modPow(bigOf(reply.subarray(128)), priv, p), size);
    const decipher = crypto.createDecipheriv('aes-128-ecb', crypto.createHash('md5').update(secret).digest(), null);
    decipher.setAutoPadding(false);
    const plain = Buffer.concat([decipher.update(reply.subarray(0, 128)), decipher.final()]);
    const username = cString(plain.subarray(0, 64));
    const password = cString(plain.subarray(64));
    return { type: T.ARD, username, password, ok: this.matches(username, password) };
  }

  private async msLogonII(wire: Wire): Promise<FakeLogin> {
    const p = 0xffffffffffffffc5n;
    const g = 5n;
    const priv = BigInt(`0x${crypto.randomBytes(8).toString('hex')}`) % p;
    const bytes8 = (n: bigint) => Buffer.from(n.toString(16).padStart(16, '0'), 'hex');
    wire.write(Buffer.concat([bytes8(g), bytes8(p), bytes8(modPow(g, priv, p))]));
    const reply = await wire.read(8 + 256 + 64);
    const secret = bytes8(modPow(BigInt(`0x${reply.subarray(0, 8).toString('hex')}`), priv, p));
    const des = new Des(Uint8Array.from(secret, reverseBits));
    const username = cString(des.decryptCbc(reply.subarray(8, 264), secret));
    const password = cString(des.decryptCbc(reply.subarray(264), secret));
    return { type: T.MSLogonII, username, password, ok: this.matches(username, password) };
  }

  private async rsaAes(wire: Wire, type: number): Promise<FakeLogin> {
    const wide = type === T.RA2_256 || type === T.RA2ne_256;
    const hash = wide ? 'sha256' : 'sha1';
    const randomSize = wide ? 32 : 16;
    const { privateKey, publicKey } = serverRsaKey();
    const jwk = publicKey.export({ format: 'jwk' });
    const serverKeyWire = Buffer.concat([u32(1024), leftPad(Buffer.from(jwk.n!, 'base64url'), 128), leftPad(Buffer.from(jwk.e!, 'base64url'), 128)]);
    wire.write(serverKeyWire);

    const bits = (await wire.read(4)).readUInt32BE(0);
    const clientSize = Math.ceil(bits / 8);
    const clientKeyData = await wire.read(2 * clientSize);
    const clientKeyWire = Buffer.concat([u32(bits), clientKeyData]);
    const encryptedRandom = await wire.read((await wire.read(2)).readUInt16BE(0));
    const block = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_NO_PADDING }, encryptedRandom);
    const clientRandom = block.subarray(block.indexOf(0, 2) + 1);

    const clientKey = crypto.createPublicKey({
      key: { kty: 'RSA', n: unsigned(clientKeyData.subarray(0, clientSize)).toString('base64url'), e: unsigned(clientKeyData.subarray(clientSize)).toString('base64url') },
      format: 'jwk',
    });
    const serverRandom = crypto.randomBytes(randomSize);
    const sealedRandom = crypto.publicEncrypt({ key: clientKey, padding: crypto.constants.RSA_PKCS1_PADDING }, serverRandom);
    wire.write(Buffer.concat([u16(sealedRandom.length), sealedRandom]));

    const derive = (a: Buffer, b: Buffer) => crypto.createHash(hash).update(Buffer.concat([a, b])).digest().subarray(0, randomSize);
    wire.encrypt(new RsaAesChannel(derive(clientRandom, serverRandom), derive(serverRandom, clientRandom)));
    const clientHash = await wire.read(wide ? 32 : 20);
    if (!clientHash.equals(crypto.createHash(hash).update(Buffer.concat([clientKeyWire, serverKeyWire])).digest())) {
      throw new Error('fake server: the client hash does not match');
    }
    wire.write(crypto.createHash(hash).update(Buffer.concat([serverKeyWire, clientKeyWire])).digest());
    const subtype = this.options.rsaAesCredentials ?? 2;
    wire.write(Buffer.from([subtype]));
    const username = (await wire.read(await wire.u8())).toString('utf8');
    const password = (await wire.read(await wire.u8())).toString('utf8');
    if (type === T.RA2ne || type === T.RA2ne_256) wire.encrypt(null);
    const login = subtype === 1 ? { username, password } : { password };
    return { type, ...login, ok: this.matches(login.username, password) };
  }

  private serverInit(wire: Wire, tight: boolean): void {
    const name = Buffer.from('fake desktop', 'utf8');
    // 32 bits per pixel, depth 24, little-endian, true colour, 8 bits a channel, red at bit 16.
    const pixelFormat = Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]);
    wire.write(Buffer.concat([u16(this.width), u16(this.height), pixelFormat, u32(name.length), name]));
    if (tight) wire.write(Buffer.alloc(8));
  }

  private get width(): number {
    return this.options.width ?? 4;
  }

  private get height(): number {
    return this.options.height ?? 3;
  }

  private async messages(wire: Wire): Promise<void> {
    let firstFull = true;
    let waiting = false;
    let sent: Rgb | null = null;
    const sendPicture = (color: Rgb) => {
      sent = color;
      const pixel = Buffer.from([color[2], color[1], color[0], 0]);
      const pixels = Buffer.concat(Array.from({ length: this.width * this.height }, () => pixel));
      wire.write(Buffer.concat([Buffer.from([0, 0]), u16(1), u16(0), u16(0), u16(this.width), u16(this.height), u32(0), pixels]));
    };
    const painter = (color: Rgb) => {
      if (!waiting) return;
      waiting = false;
      sendPicture(color);
    };
    this.painters.add(painter);
    this.wires.add(wire);
    try {
      for (;;) {
        const type = await wire.u8();
        if (type === 0) await wire.read(19);
        else if (type === 2) await wire.read(4 * (await wire.read(3)).readUInt16BE(1));
        else if (type === 3) {
          const incremental = (await wire.read(9))[0] !== 0;
          this.requests.push(incremental);
          if (!incremental && firstFull) {
            firstFull = false;
            wire.write(Buffer.concat([Buffer.from([0, 0]), u16(1), u16(0), u16(0), u16(this.width), u16(this.height), u32(DESKTOP_SIZE)]));
          } else if (this.options.noPixels) {
            waiting = true;
          } else if (!incremental || sent !== this.color) {
            sendPicture(this.color);
          } else {
            waiting = true;
          }
        } else if (type === 4) {
          const key = await wire.read(7);
          this.keys.push({ keysym: key.readUInt32BE(3), down: key[0] !== 0 });
        } else if (type === 5) {
          const event = await wire.read(5);
          this.pointer.push({ mask: event[0]!, x: event.readUInt16BE(1), y: event.readUInt16BE(3) });
        } else if (type === 6) {
          const text = await wire.read((await wire.read(7)).readUInt32BE(3));
          this.clipboard.push(text.toString('latin1'));
        }
        else throw new Error(`fake server: client message ${type}`);
      }
    } finally {
      this.painters.delete(painter);
      this.wires.delete(wire);
    }
  }
}
