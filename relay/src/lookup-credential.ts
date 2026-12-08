import { createPublicKey, type KeyObject, verify } from 'node:crypto';

/**
 * A lookup credential lets a paired phone's notification extension join one link, as a lookup, for
 * a short look at its host. The server signs it (Ed25519) for the pairing's own user, host and link;
 * the relay checks it with the public key alone, so it holds no secret. Format: the base64url JSON
 * claims `{u, h, l, exp}`, a dot, then the base64url signature over `conduit-lookup-v1.` and the
 * claims part.
 */
export interface LookupCredential {
  userId: string;
  hostId: string;
  linkId: string;
  /** Ms since the epoch. */
  expiresAt: number;
}

const DOMAIN = 'conduit-lookup-v1.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^([A-Za-z0-9_-]{1,1024})\.([A-Za-z0-9_-]{86})$/;
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;

/** The relay's lookup key from its setting: 32 raw bytes as base64url. Null when unset or not one. */
export function lookupKey(raw: string | undefined): KeyObject | null {
  const x = raw?.trim();
  if (!x || !RAW_KEY.test(x)) return null;
  try {
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
  } catch {
    return null;
  }
}

/** The credential's claims when `key` signed it and it has not run out by `now`; otherwise null. */
export function readLookupCredential(token: string, key: KeyObject, now: number): LookupCredential | null {
  const parts = TOKEN.exec(token);
  if (!parts) return null;
  const [, payload, signature] = parts as unknown as [string, string, string];
  if (!verify(null, Buffer.from(DOMAIN + payload), key, Buffer.from(signature, 'base64url'))) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) return null;
  const { u, h, l, exp } = claims as Record<string, unknown>;
  if (typeof u !== 'string' || typeof h !== 'string' || typeof l !== 'string') return null;
  if (!UUID.test(u) || !UUID.test(h) || !UUID.test(l)) return null;
  if (typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp * 1000 <= now) return null;
  return { userId: u, hostId: h, linkId: l, expiresAt: exp * 1000 };
}
