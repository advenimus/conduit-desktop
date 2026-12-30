import { type KeyObject, sign } from 'node:crypto';

/** What a relay token says (`relay/src/relay-token.ts` reads it). Times in seconds. */
export interface RelayTokenClaims {
  userId: string;
  linkId: string;
  issuedAt: number;
  expiresAt: number;
  pairingAllowed: boolean;
  /** The link with its host while it is live; empty once it is not. */
  links: { id: string; host_id: string }[];
}

const RELAY_PURPOSE = 'conduit-relay-v1.';

/**
 * A token that admits one device to one link at the relay: it names the link's user, says whether
 * their plan includes pairing and whether the link is live, and is good for the relay alone. The
 * relay checks it with the public half of `key`.
 */
export function signRelayToken(c: RelayTokenClaims, key: KeyObject): string {
  const body = { u: c.userId, l: c.linkId, scope: 'relay', iat: c.issuedAt, exp: c.expiresAt, pairing_allowed: c.pairingAllowed, links: c.links };
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(RELAY_PURPOSE + payload), key).toString('base64url')}`;
}
