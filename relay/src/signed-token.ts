import { createPublicKey, type KeyObject, verify } from 'node:crypto';

// The tokens the server signs for the relay (Ed25519): the base64url JSON claims, a dot, then the
// base64url signature over a purpose prefix and the claims part. The prefix keeps a token of one
// purpose from passing as another. The relay checks them with public keys only.

const TOKEN = /^([A-Za-z0-9_-]{1,1024})\.([A-Za-z0-9_-]{86})$/;
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An Ed25519 public key from a setting: 32 raw bytes as base64url. Null when unset or not one. */
export function ed25519PublicKey(raw: string | undefined): KeyObject | null {
  const x = raw?.trim();
  if (!x || !RAW_KEY.test(x)) return null;
  try {
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
  } catch {
    return null;
  }
}

/** The claims of `token` when `key` signed them for `purpose`; null otherwise or when they are not an object. */
export function readSigned(token: string, key: KeyObject, purpose: string): Record<string, unknown> | null {
  const parts = TOKEN.exec(token);
  if (!parts) return null;
  const [, payload, signature] = parts as unknown as [string, string, string];
  if (!verify(null, Buffer.from(purpose + payload), key, Buffer.from(signature, 'base64url'))) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  return typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
}

export const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Seconds since the epoch as the server writes them. */
export const isSeconds = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
