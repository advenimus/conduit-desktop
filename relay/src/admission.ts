import type { AccessCache } from './access-cache.ts';
import { type Backend, BackendError, UNAUTHORIZED } from './appwrite.ts';
import { BusyError, type CallLimiter } from './call-limiter.ts';
import { jwtClaims } from './jwt-claims.ts';
import type { LinkRequest } from './link-request.ts';

export type Refusal =
  | { status: 401; reason: 'session' }
  | { status: 403; reason: 'plan' }
  | { status: 404; reason: 'link' }
  | { status: 429; reason: 'user-limit' }
  | { status: 503; reason: 'busy' };

export type Admission = { ok: true; userId: string; jwt: string; expiresAt: number } | ({ ok: false } & Refusal);

export type Revocation = { ok: true; userId: string; removed: boolean } | ({ ok: false } & Extract<Refusal, { status: 401 | 429 | 503 }>);

export type Verdict = { ok: true } | { ok: false; status: 401 | 403 | 404 } | { ok: false; status: 'unknown' };

export interface Gate {
  /** Decides an upgrade: a session Appwrite accepts, a plan with pairing, and a link of that user to that host. */
  admit(req: LinkRequest): Promise<Admission>;
  /** Checks a fresh JWT sent over an open link: it must be valid and belong to the same user. */
  refresh(userId: string, jwt: string): Promise<{ ok: true; expiresAt: number } | { ok: false; status: 401 | 'unknown' }>;
  /** Checks an open link again: the session, then the plan and the link. Backend trouble is 'unknown'. */
  recheck(userId: string, jwt: string, hostId: string, linkId: string): Promise<Verdict>;
  /**
   * Asks the backend afresh, as the caller, whether `linkId` is still one of their live links, and
   * keeps that answer for later upgrades. Removed means the caller's own fresh answer lacks it.
   */
  revoke(jwt: string | null, linkId: string): Promise<Revocation>;
}

export interface GateDeps {
  backend: Backend;
  limiter: CallLimiter;
  cache: AccessCache;
  now: () => number;
  socketsOf: (userId: string) => number;
  maxSocketsPerUser: number;
  /** One more revoke for this user now, or false past their budget. */
  takeRevoke: (userId: string) => boolean;
}

const SESSION = { status: 401, reason: 'session' } as const;
const BUSY = { status: 503, reason: 'busy' } as const;

function transient(err: unknown): boolean {
  return err instanceof BusyError || err instanceof BackendError;
}

export function createGate(deps: GateDeps): Gate {
  const { backend, limiter, cache, now } = deps;

  /** The user a JWT belongs to if it claims a future expiry and Appwrite accepts it for that same user. */
  async function sessionUser(jwt: string): Promise<{ userId: string; expiresAt: number } | typeof UNAUTHORIZED> {
    const claims = jwtClaims(jwt);
    if (claims === null || claims.expiresAt <= now()) return UNAUTHORIZED;
    const account = await limiter.run(() => backend.account(jwt));
    if (account === UNAUTHORIZED || account.userId !== claims.userId) return UNAUTHORIZED;
    return { userId: account.userId, expiresAt: claims.expiresAt };
  }

  async function linkVerdict(
    userId: string,
    jwt: string,
    hostId: string,
    linkId: string,
  ): Promise<{ ok: true } | ({ ok: false } & Exclude<Refusal, { status: 429 | 503 }>)> {
    const access = await cache.lookup(userId, jwt, linkId);
    if (access === UNAUTHORIZED) return { ok: false, ...SESSION };
    if (!access.pairingAllowed) return { ok: false, status: 403, reason: 'plan' };
    if (access.links.get(linkId) !== hostId) return { ok: false, status: 404, reason: 'link' };
    return { ok: true };
  }

  return {
    async admit(req) {
      if (req.jwt === null) return { ok: false, ...SESSION };
      const jwt = req.jwt;
      try {
        const session = await sessionUser(jwt);
        if (session === UNAUTHORIZED) return { ok: false, ...SESSION };
        if (deps.socketsOf(session.userId) >= deps.maxSocketsPerUser) return { ok: false, status: 429, reason: 'user-limit' };
        const verdict = await linkVerdict(session.userId, jwt, req.hostId, req.linkId);
        if (!verdict.ok) return verdict;
        return { ok: true, userId: session.userId, jwt, expiresAt: session.expiresAt };
      } catch (err) {
        if (transient(err)) return { ok: false, ...BUSY };
        throw err;
      }
    },

    async refresh(userId, jwt) {
      try {
        const session = await sessionUser(jwt);
        if (session === UNAUTHORIZED || session.userId !== userId) return { ok: false, status: 401 };
        return { ok: true, expiresAt: session.expiresAt };
      } catch (err) {
        if (transient(err)) return { ok: false, status: 'unknown' };
        throw err;
      }
    },

    async recheck(userId, jwt, hostId, linkId) {
      try {
        const session = await sessionUser(jwt);
        if (session === UNAUTHORIZED || session.userId !== userId) return { ok: false, status: 401 };
        const verdict = await linkVerdict(userId, jwt, hostId, linkId);
        return verdict.ok ? verdict : { ok: false, status: verdict.status };
      } catch (err) {
        if (transient(err)) return { ok: false, status: 'unknown' };
        throw err;
      }
    },

    async revoke(jwt, linkId) {
      if (jwt === null) return { ok: false, ...SESSION };
      try {
        const session = await sessionUser(jwt);
        if (session === UNAUTHORIZED) return { ok: false, ...SESSION };
        if (!deps.takeRevoke(session.userId)) return { ok: false, status: 429, reason: 'user-limit' };
        const access = await cache.reload(session.userId, jwt);
        if (access === UNAUTHORIZED) return { ok: false, ...SESSION };
        return { ok: true, userId: session.userId, removed: !access.links.has(linkId) };
      } catch (err) {
        if (transient(err)) return { ok: false, ...BUSY };
        throw err;
      }
    },
  };
}
