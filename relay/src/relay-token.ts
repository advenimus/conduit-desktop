import type { KeyObject } from 'node:crypto';
import { isId, isSeconds, readSigned } from './signed-token.ts';

/**
 * A relay token admits one device to one of its account's links. The server signs it (`relay_token`,
 * Ed25519) for the signed-in caller and one of their pairings; the relay checks it with the public
 * key alone and asks the backend nothing. It is good for the relay only and for a few minutes, so the
 * relay never holds a session that works anywhere else. Format as the lookup credential's, over
 * `conduit-relay-v1.`, with the claims
 * `{u, l, scope: "relay", iat, exp, pairing_allowed, links: [{id, host_id}]}`: `links` holds the link
 * `l` with its host while it is live, and is empty once it is not.
 */
export interface RelayToken {
  userId: string;
  linkId: string;
  /** The link's host while the link is live; null once it is removed or its code lapsed. */
  hostId: string | null;
  pairingAllowed: boolean;
  /** Ms since the epoch. */
  issuedAt: number;
  expiresAt: number;
}

const PURPOSE = 'conduit-relay-v1.';
const SCOPE = 'relay';
/** The longest life the relay takes a token for; the server gives five minutes. */
export const RELAY_TOKEN_MAX_SECONDS = 10 * 60;

function liveHost(links: unknown, linkId: string): string | null | undefined {
  if (!Array.isArray(links) || links.length > 1) return undefined;
  if (links.length === 0) return null;
  const { id, host_id } = (links[0] ?? {}) as Record<string, unknown>;
  return id === linkId && isId(host_id) ? host_id : undefined;
}

/** The token's claims when `key` signed it for the relay and it has not run out by `now`; otherwise null. */
export function readRelayToken(token: string, key: KeyObject, now: number): RelayToken | null {
  const claims = readSigned(token, key, PURPOSE);
  if (claims === null || claims.scope !== SCOPE) return null;
  const { u, l, iat, exp, pairing_allowed } = claims;
  if (!isId(u) || !isId(l) || typeof pairing_allowed !== 'boolean') return null;
  if (!isSeconds(iat) || !isSeconds(exp) || exp <= iat || exp - iat > RELAY_TOKEN_MAX_SECONDS || exp * 1000 <= now) return null;
  const hostId = liveHost(claims.links, l);
  if (hostId === undefined) return null;
  return { userId: u, linkId: l, hostId, pairingAllowed: pairing_allowed, issuedAt: iat * 1000, expiresAt: exp * 1000 };
}
