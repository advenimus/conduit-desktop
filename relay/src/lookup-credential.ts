import type { KeyObject } from 'node:crypto';
import { isId, isSeconds, readSigned } from './signed-token.ts';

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

const PURPOSE = 'conduit-lookup-v1.';

/** The credential's claims when `key` signed it and it has not run out by `now`; otherwise null. */
export function readLookupCredential(token: string, key: KeyObject, now: number): LookupCredential | null {
  const claims = readSigned(token, key, PURPOSE);
  if (claims === null) return null;
  const { u, h, l, exp } = claims;
  if (!isId(u) || !isId(h) || !isId(l)) return null;
  if (!isSeconds(exp) || exp * 1000 <= now) return null;
  return { userId: u, hostId: h, linkId: l, expiresAt: exp * 1000 };
}
