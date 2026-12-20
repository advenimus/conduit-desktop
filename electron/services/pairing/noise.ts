/**
 * Noise (revision 34) for the one suite the pairing link uses: 25519, AESGCM, SHA256. Only these
 * primitives exist in the Electron main process (BoringSSL), and the phone has the same ones in
 * CryptoKit, so both sides run identical bytes. Held to the official vectors and the Conduit vector.
 *
 * No relative imports: the live harness's stand-in phone loads this file directly.
 */

import crypto from 'node:crypto';

const HASHLEN = 32;
const DHLEN = 32;
const TAGLEN = 16;
const KEYLEN = 32;
export const MAX_NOISE_MESSAGE = 65_535;
const NONCE_LIMIT = (1n << 64n) - 1n;
const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex');

type Token = 'e' | 's' | 'ee' | 'es' | 'se' | 'ss' | 'psk';

interface PatternSpec {
  readonly initiatorPre: readonly 's'[];
  readonly responderPre: readonly 's'[];
  readonly messages: readonly (readonly Token[])[];
}

const PATTERNS = {
  IK: { initiatorPre: [], responderPre: ['s'], messages: [['e', 'es', 's', 'ss'], ['e', 'ee', 'se']] },
  IKpsk1: { initiatorPre: [], responderPre: ['s'], messages: [['e', 'es', 's', 'ss', 'psk'], ['e', 'ee', 'se']] },
  IKpsk2: { initiatorPre: [], responderPre: ['s'], messages: [['e', 'es', 's', 'ss'], ['e', 'ee', 'se', 'psk']] },
  KK: { initiatorPre: ['s'], responderPre: ['s'], messages: [['e', 'es', 'ss'], ['e', 'ee', 'se']] },
  XX: { initiatorPre: [], responderPre: [], messages: [['e'], ['e', 'ee', 's', 'es'], ['s', 'se']] },
  XXpsk3: { initiatorPre: [], responderPre: [], messages: [['e'], ['e', 'ee', 's', 'es'], ['s', 'se', 'psk']] },
} as const satisfies Record<string, PatternSpec>;

export type NoisePattern = keyof typeof PATTERNS;

export class NoiseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoiseError';
  }
}

export interface KeyPair {
  readonly publicKey: Buffer;
  readonly privateKey: Buffer;
}

export function keyPairFromPrivate(privateKey: Uint8Array): KeyPair {
  if (privateKey.length !== DHLEN) throw new NoiseError('a private key is 32 bytes');
  const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, privateKey]), format: 'der', type: 'pkcs8' });
  const spki = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  return { publicKey: Buffer.from(spki.subarray(spki.length - DHLEN)), privateKey: Buffer.from(privateKey) };
}

export function generateKeyPair(): KeyPair {
  return keyPairFromPrivate(crypto.randomBytes(DHLEN));
}

/** X25519. A result of all zeros means the other side sent a low-order point, which is refused. */
export function dh(mine: KeyPair, theirPublic: Uint8Array): Buffer {
  if (theirPublic.length !== DHLEN) throw new NoiseError('a public key is 32 bytes');
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, mine.privateKey]), format: 'der', type: 'pkcs8' });
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([SPKI_X25519, theirPublic]), format: 'der', type: 'spki' });
  let shared: Buffer;
  try {
    shared = crypto.diffieHellman({ privateKey, publicKey });
  } catch {
    throw new NoiseError('the other side sent a low-order key');
  }
  // OpenSSL and BoringSSL already refuse an all-zero result; this keeps the rule if that ever changes.
  if (shared.every((b) => b === 0)) throw new NoiseError('the other side sent a low-order key');
  return shared;
}

const hash = (data: Uint8Array): Buffer => crypto.createHash('sha256').update(data).digest();
export const hmacSha256 = (key: Uint8Array, data: Uint8Array): Buffer => crypto.createHmac('sha256', key).update(data).digest();

function hkdf(chainingKey: Buffer, input: Uint8Array): [Buffer, Buffer, Buffer] {
  const temp = hmacSha256(chainingKey, input);
  const one = hmacSha256(temp, Buffer.from([1]));
  const two = hmacSha256(temp, Buffer.concat([one, Buffer.from([2])]));
  const three = hmacSha256(temp, Buffer.concat([two, Buffer.from([3])]));
  return [one, two, three];
}

function nonceBytes(n: bigint): Buffer {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(n, 4);
  return iv;
}

/** One direction of encryption. The nonce counts messages and moves only on success. */
export class CipherState {
  private readonly key: Buffer | null;
  private n = 0n;

  constructor(key: Buffer | null = null) {
    if (key !== null && key.length !== KEYLEN) throw new NoiseError('a cipher key is 32 bytes');
    this.key = key;
  }

  get hasKey(): boolean {
    return this.key !== null;
  }

  /** The nonce the next message uses. */
  get nonce(): bigint {
    return this.n;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Buffer {
    if (this.key === null) return Buffer.from(plaintext);
    if (this.n >= NONCE_LIMIT) throw new NoiseError('this link has sent all the messages it can');
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, nonceBytes(this.n), { authTagLength: TAGLEN });
    cipher.setAAD(ad);
    const out = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    this.n += 1n;
    return out;
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Buffer {
    if (this.key === null) return Buffer.from(ciphertext);
    if (this.n >= NONCE_LIMIT) throw new NoiseError('this link has received all the messages it can');
    if (ciphertext.length < TAGLEN) throw new NoiseError('a message is too short to be real');
    const body = ciphertext.subarray(0, ciphertext.length - TAGLEN);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, nonceBytes(this.n), { authTagLength: TAGLEN });
    decipher.setAAD(ad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAGLEN));
    let out: Buffer;
    try {
      out = Buffer.concat([decipher.update(body), decipher.final()]);
    } catch {
      throw new NoiseError('a message did not decrypt');
    }
    this.n += 1n;
    return out;
  }
}

class SymmetricState {
  private ck: Buffer;
  h: Buffer;
  cipher = new CipherState();

  constructor(protocolName: string) {
    const name = Buffer.from(protocolName, 'ascii');
    this.h = name.length <= HASHLEN ? Buffer.concat([name, Buffer.alloc(HASHLEN - name.length)]) : hash(name);
    this.ck = Buffer.from(this.h);
  }

  mixHash(data: Uint8Array): void {
    this.h = hash(Buffer.concat([this.h, data]));
  }

  mixKey(input: Uint8Array): void {
    const [ck, k] = hkdf(this.ck, input);
    this.ck = ck;
    this.cipher = new CipherState(k);
  }

  mixKeyAndHash(input: Uint8Array): void {
    const [ck, th, k] = hkdf(this.ck, input);
    this.ck = ck;
    this.mixHash(th);
    this.cipher = new CipherState(k);
  }

  encryptAndHash(plaintext: Uint8Array): Buffer {
    const out = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(out);
    return out;
  }

  decryptAndHash(ciphertext: Uint8Array): Buffer {
    const out = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return out;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf(this.ck, Buffer.alloc(0));
    return [new CipherState(k1), new CipherState(k2)];
  }
}

export interface HandshakeOptions {
  pattern: NoisePattern;
  initiator: boolean;
  prologue: Uint8Array;
  /** This side's static key. */
  s?: KeyPair;
  /** The other side's static key, when the pattern has it known in advance. */
  rs?: Uint8Array;
  psks?: readonly Uint8Array[];
  /** Fixed ephemeral key, for test vectors only. Left out, each handshake makes a fresh one. */
  ephemeral?: KeyPair;
}

/** The two directions after the handshake, the handshake hash, and the other side's static key. */
export interface Transport {
  readonly send: CipherState;
  readonly receive: CipherState;
  readonly handshakeHash: Buffer;
  readonly remoteStatic: Buffer | null;
}

/** One handshake. Any failed step ends it: it cannot be used again. */
export class HandshakeState {
  private readonly initiator: boolean;
  private readonly usesPsk: boolean;
  private readonly pending: (readonly Token[])[];
  private readonly psks: Uint8Array[];
  private readonly sym: SymmetricState;
  private readonly s: KeyPair | null;
  private e: KeyPair | null;
  private rs: Buffer | null;
  private re: Buffer | null = null;
  private broken = false;
  private transport: Transport | null = null;

  constructor(opts: HandshakeOptions) {
    const spec: PatternSpec | undefined = PATTERNS[opts.pattern];
    if (!spec) throw new NoiseError(`unsupported pattern ${String(opts.pattern)}`);
    this.initiator = opts.initiator;
    this.usesPsk = opts.pattern.includes('psk');
    this.pending = spec.messages.map((m) => [...m]);
    this.psks = [...(opts.psks ?? [])];
    this.s = opts.s ?? null;
    this.e = opts.ephemeral ?? null;
    this.rs = opts.rs ? Buffer.from(opts.rs) : null;
    this.sym = new SymmetricState(`Noise_${opts.pattern}_25519_AESGCM_SHA256`);
    this.sym.mixHash(opts.prologue);
    this.mixPreMessage(spec.initiatorPre.length > 0, this.initiator);
    this.mixPreMessage(spec.responderPre.length > 0, !this.initiator);
  }

  private mixPreMessage(present: boolean, mine: boolean): void {
    if (!present) return;
    const key = mine ? this.s?.publicKey : this.rs;
    if (!key) throw new NoiseError('a static key the pattern needs is missing');
    this.sym.mixHash(key);
  }

  get finished(): boolean {
    return this.transport !== null;
  }

  writeMessage(payload: Uint8Array = Buffer.alloc(0)): Buffer {
    return this.step(() => {
      const out: Buffer[] = [];
      for (const token of this.nextTokens()) {
        if (token === 'e') {
          this.e ??= generateKeyPair();
          out.push(this.e.publicKey);
          this.mixEphemeral(this.e.publicKey);
        } else if (token === 's') {
          if (!this.s) throw new NoiseError('this side has no static key');
          out.push(this.sym.encryptAndHash(this.s.publicKey));
        } else {
          this.mixToken(token);
        }
      }
      out.push(this.sym.encryptAndHash(payload));
      const message = Buffer.concat(out);
      if (message.length > MAX_NOISE_MESSAGE) throw new NoiseError('a handshake message is too long');
      return message;
    });
  }

  readMessage(message: Uint8Array): Buffer {
    return this.step(() => {
      if (message.length > MAX_NOISE_MESSAGE) throw new NoiseError('a handshake message is too long');
      let offset = 0;
      const take = (n: number): Buffer => {
        if (offset + n > message.length) throw new NoiseError('a handshake message is too short');
        const part = Buffer.from(message.subarray(offset, offset + n));
        offset += n;
        return part;
      };
      for (const token of this.nextTokens()) {
        if (token === 'e') {
          this.re = take(DHLEN);
          this.mixEphemeral(this.re);
        } else if (token === 's') {
          this.rs = this.sym.decryptAndHash(take(this.sym.cipher.hasKey ? DHLEN + TAGLEN : DHLEN));
        } else {
          this.mixToken(token);
        }
      }
      return this.sym.decryptAndHash(message.subarray(offset));
    });
  }

  /** The transport keys; only once the handshake has finished. */
  split(): Transport {
    if (!this.transport) throw new NoiseError('the handshake has not finished');
    return this.transport;
  }

  private step(run: () => Buffer): Buffer {
    if (this.broken) throw new NoiseError('this handshake already failed');
    try {
      const out = run();
      if (this.pending.length === 0) this.finish();
      return out;
    } catch (err) {
      this.broken = true;
      throw err instanceof NoiseError ? err : new NoiseError('the handshake failed');
    }
  }

  private nextTokens(): readonly Token[] {
    const tokens = this.pending.shift();
    if (!tokens) throw new NoiseError('the handshake has already finished');
    return tokens;
  }

  private mixEphemeral(publicKey: Buffer): void {
    this.sym.mixHash(publicKey);
    if (this.usesPsk) this.sym.mixKey(publicKey);
  }

  private mixToken(token: Exclude<Token, 'e' | 's'>): void {
    if (token === 'psk') {
      const psk = this.psks.shift();
      if (!psk || psk.length !== KEYLEN) throw new NoiseError('the pre-shared secret is missing or not 32 bytes');
      this.sym.mixKeyAndHash(psk);
      return;
    }
    this.sym.mixKey(dh(this.localKey(token), this.remoteKey(token)));
  }

  private localKey(token: 'ee' | 'es' | 'se' | 'ss'): KeyPair {
    const useStatic = token === 'ss' || (token === 'es' ? !this.initiator : token === 'se' ? this.initiator : false);
    const key = useStatic ? this.s : this.e;
    if (!key) throw new NoiseError('a key the pattern needs is missing');
    return key;
  }

  private remoteKey(token: 'ee' | 'es' | 'se' | 'ss'): Buffer {
    const useStatic = token === 'ss' || (token === 'es' ? this.initiator : token === 'se' ? !this.initiator : false);
    const key = useStatic ? this.rs : this.re;
    if (!key) throw new NoiseError('a key the pattern needs is missing');
    return key;
  }

  private finish(): void {
    const [first, second] = this.sym.split();
    this.transport = {
      send: this.initiator ? first : second,
      receive: this.initiator ? second : first,
      handshakeHash: Buffer.from(this.sym.h),
      remoteStatic: this.rs,
    };
  }
}
