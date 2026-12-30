/**
 * The fixed parts of pairing a phone: the protocol, the QR code contents, the prologues, the short
 * code, and the few messages the pairing link carries. docs/PAIRING.md is the contract the phone
 * follows; the vectors in __vectors__ pin the bytes.
 *
 * No runtime relative imports: the live harness's stand-in phone loads this file directly.
 */

import crypto from 'node:crypto';

export const PAIRING_PATTERN = 'IKpsk1';
const OFFER_PREFIX = 'conduit-pair-v1:';
const KEY_BYTES = 32;
const ID_BYTES = 16;
const OFFER_BYTES = ID_BYTES * 2 + KEY_BYTES * 2 + 8;
const NAME_MAX = 64;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32_RE = /^[0-9a-f]{32}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
/** The phone's approval key: an uncompressed P-256 point (0x04, x, y), in lowercase hex. */
const APPROVAL_KEY_RE = /^04[0-9a-f]{128}$/;

/** What the host's QR code carries. Ids are lowercase UUIDs; the expiry is milliseconds since 1970. */
export interface PairingOffer {
  readonly pairingId: string;
  readonly hostId: string;
  readonly hostLinkPublic: Buffer;
  readonly secret: Buffer;
  readonly expiresAt: number;
}

/** `approvalKey` is the public key the phone signs always-ask answers with; null from a phone that sent none. */
export type LinkMessage = { t: 'confirm'; approvalKey: Buffer | null } | { t: 'cancel' } | { t: 'linked'; linkId: string; linkSecret: Buffer };

export function idBytes(id: string): Buffer {
  if (!UUID_RE.test(id)) throw new Error('an id must be a UUID');
  return Buffer.from(id.replace(/-/g, ''), 'hex');
}

export function idFromBytes(bytes: Uint8Array): string {
  if (bytes.length !== ID_BYTES) throw new Error('an id is 16 bytes');
  const h = Buffer.from(bytes).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function key32(bytes: Uint8Array, what: string): Buffer {
  if (bytes.length !== KEY_BYTES) throw new Error(`${what} must be 32 bytes`);
  return Buffer.from(bytes);
}

export function encodeOffer(offer: PairingOffer): string {
  const expiry = Buffer.alloc(8);
  expiry.writeBigUInt64BE(BigInt(offer.expiresAt));
  const raw = Buffer.concat([
    idBytes(offer.pairingId),
    idBytes(offer.hostId),
    key32(offer.hostLinkPublic, 'the host link key'),
    key32(offer.secret, 'the pairing secret'),
    expiry,
  ]);
  return OFFER_PREFIX + raw.toString('base64url');
}

export function decodeOffer(text: string): PairingOffer {
  const raw = text.startsWith(OFFER_PREFIX) ? Buffer.from(text.slice(OFFER_PREFIX.length), 'base64url') : Buffer.alloc(0);
  if (raw.length !== OFFER_BYTES) throw new Error('not a Conduit pairing code');
  return {
    pairingId: idFromBytes(raw.subarray(0, 16)),
    hostId: idFromBytes(raw.subarray(16, 32)),
    hostLinkPublic: Buffer.from(raw.subarray(32, 64)),
    secret: Buffer.from(raw.subarray(64, 96)),
    expiresAt: Number(raw.readBigUInt64BE(96)),
  };
}

export const pairingPrologue = (pairingId: string): Buffer => Buffer.concat([Buffer.from('conduit-pair-v1'), idBytes(pairingId)]);
export const linkPrologue = (linkId: string): Buffer => Buffer.concat([Buffer.from('conduit-link-v1'), idBytes(linkId)]);

/** HMAC-SHA256 keyed with the handshake hash over a fixed label; first 4 bytes, big-endian, mod 1,000,000. */
export function pairingCode(handshakeHash: Uint8Array): string {
  if (handshakeHash.length !== KEY_BYTES) throw new Error('a handshake hash is 32 bytes');
  const mac = crypto.createHmac('sha256', handshakeHash).update('conduit-pair-code-v1').digest();
  return String(mac.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

export const formatCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;

export const phoneHello = (name: string): Buffer => Buffer.from(JSON.stringify({ device: name }));
export const hostHello = (name: string): Buffer => Buffer.from(JSON.stringify({ host: name }));

export function confirmMessage(approvalKey?: Uint8Array): Buffer {
  if (approvalKey === undefined) return Buffer.from(JSON.stringify({ t: 'confirm' }));
  const hex = Buffer.from(approvalKey).toString('hex');
  if (!APPROVAL_KEY_RE.test(hex)) throw new Error('an approval key is a 65-byte uncompressed P-256 point');
  return Buffer.from(JSON.stringify({ t: 'confirm', approvalKey: hex }));
}
export const cancelMessage = (): Buffer => Buffer.from(JSON.stringify({ t: 'cancel' }));
export const linkedMessage = (linkId: string, linkSecret: Uint8Array): Buffer =>
  Buffer.from(JSON.stringify({ t: 'linked', linkId: idBytes(linkId).toString('hex'), linkSecret: key32(linkSecret, 'the link secret').toString('hex') }));

function parseJson(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** True for a point on P-256; a key off the curve could never check a signature. */
function onCurve(point: Buffer): boolean {
  try {
    crypto.createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
      format: 'jwk',
    });
    return true;
  } catch {
    return false;
  }
}

function confirmOf(raw: unknown): LinkMessage | null {
  if (raw === undefined) return { t: 'confirm', approvalKey: null };
  if (typeof raw !== 'string' || !APPROVAL_KEY_RE.test(raw)) return null;
  const key = Buffer.from(raw, 'hex');
  return onCurve(key) ? { t: 'confirm', approvalKey: key } : null;
}

export function parseLinkMessage(bytes: Uint8Array): LinkMessage | null {
  const msg = parseJson(bytes);
  if (msg?.t === 'confirm') return confirmOf(msg.approvalKey);
  if (msg?.t === 'cancel') return { t: msg.t };
  if (msg?.t !== 'linked' || typeof msg.linkId !== 'string' || typeof msg.linkSecret !== 'string') return null;
  if (!HEX32_RE.test(msg.linkId) || !HEX64_RE.test(msg.linkSecret)) return null;
  return { t: 'linked', linkId: idFromBytes(Buffer.from(msg.linkId, 'hex')), linkSecret: Buffer.from(msg.linkSecret, 'hex') };
}

/**
 * The other side's name from a handshake payload, as a plain one-line label only. Handshake
 * payloads can be replayed and are never acted on; the name is shown, nothing more.
 */
export function deviceNameFrom(payload: Uint8Array, field: 'device' | 'host'): string | null {
  const raw = parseJson(payload)?.[field];
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return name.length > 0 ? name : null;
}
