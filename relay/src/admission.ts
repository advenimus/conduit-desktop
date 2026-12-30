import type { KeyObject } from 'node:crypto';
import type { LinkRequest } from './link-request.ts';
import { readRelayToken, type RelayToken } from './relay-token.ts';
import type { RevokedLinks } from './revoked-links.ts';

export type Refusal =
  | { status: 401; reason: 'session' }
  | { status: 403; reason: 'plan' }
  | { status: 404; reason: 'link' }
  | { status: 429; reason: 'user-limit' };

export type Admission = { ok: true; token: RelayToken } | ({ ok: false } & Refusal);

export type Revocation = { ok: true; token: RelayToken; removed: boolean } | ({ ok: false } & Extract<Refusal, { status: 401 | 429 }>);

export type Renewal = { ok: true; token: RelayToken } | { ok: false; status: 401 | 403 | 404 };

/** Where a link socket is: whose link, at which host. */
export interface Place {
  userId: string;
  hostId: string;
  linkId: string;
}

export interface Gate {
  /** Decides an upgrade: a relay token for this link, a plan with pairing, the link live at this host and not cut since. */
  admit(req: LinkRequest): Admission;
  /** Checks a fresh token sent over an open link by the same rules, for the same user, link and host. */
  refresh(place: Place, raw: string): Renewal;
  /**
   * Reads a token sent to cut `linkId`: removed when the token, made for that link, no longer lists
   * it as live. Only the caller's own link can be named, since the server signs tokens only for those.
   */
  revoke(raw: string | null, linkId: string): Revocation;
}

export interface GateDeps {
  key: KeyObject;
  now: () => number;
  revoked: RevokedLinks;
  socketsOf: (userId: string) => number;
  maxSocketsPerUser: number;
  /** One more revoke for this user now, or false past their budget. */
  takeRevoke: (userId: string) => boolean;
}

const SESSION = { status: 401, reason: 'session' } as const;
const PLAN = { status: 403, reason: 'plan' } as const;
const LINK = { status: 404, reason: 'link' } as const;

export function createGate(deps: GateDeps): Gate {
  const read = (raw: string | null) => (raw === null ? null : readRelayToken(raw, deps.key, deps.now()));

  /** A token from before the latest one that proved the link removed may still list it. */
  const cutSince = (t: RelayToken) => {
    const cutAt = deps.revoked.cutAt(t.userId, t.linkId);
    return cutAt !== undefined && t.issuedAt <= cutAt;
  };

  const linkVerdict = (t: RelayToken, hostId: string) => {
    if (!t.pairingAllowed) return PLAN;
    if (t.hostId !== hostId || cutSince(t)) return LINK;
    return null;
  };

  return {
    admit(req) {
      const token = read(req.token);
      if (token === null || token.linkId !== req.linkId) return { ok: false, ...SESSION };
      if (deps.socketsOf(token.userId) >= deps.maxSocketsPerUser) return { ok: false, status: 429, reason: 'user-limit' };
      const refusal = linkVerdict(token, req.hostId);
      return refusal ? { ok: false, ...refusal } : { ok: true, token };
    },

    refresh(place, raw) {
      const token = read(raw);
      if (token === null || token.userId !== place.userId || token.linkId !== place.linkId) return { ok: false, status: 401 };
      const refusal = linkVerdict(token, place.hostId);
      return refusal ? { ok: false, status: refusal.status } : { ok: true, token };
    },

    revoke(raw, linkId) {
      const token = read(raw);
      if (token === null || token.linkId !== linkId) return { ok: false, ...SESSION };
      if (!deps.takeRevoke(token.userId)) return { ok: false, status: 429, reason: 'user-limit' };
      return { ok: true, token, removed: token.hostId === null };
    },
  };
}
