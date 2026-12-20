import type { RpcResult } from '../pairing/pairing-service.js';

/**
 * The server's answer about a link: a relay token while the link is live, or that it is not. `live`
 * is false once the token's `links` no longer lists the link (removed, or its code lapsed), or the
 * server says it has no such pairing for this account; such an answer may carry no token.
 */
export type RelayGrant = { token: string; live: true } | { token: string | null; live: false };

/** The server's answer that the account has no such pairing. */
const NO_SUCH_PAIRING = 'P0002';

export interface RelayTokenDeps {
  signedIn(): boolean;
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
}

/**
 * Whether the claims of `token` list `linkId` as live; null when they cannot be read. The claims
 * are the server's own answer over the account's session, so the token's signature, which only the
 * relay can check, is not needed to believe them.
 */
function listsLink(token: string, linkId: string): boolean | null {
  const [claimsPart] = token.split('.');
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(claimsPart ?? '', 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const links = (claims as { l?: unknown; links?: unknown } | null)?.links;
  if ((claims as { l?: unknown } | null)?.l !== linkId || !Array.isArray(links)) return null;
  return links.some((l) => (l as { id?: unknown } | null)?.id === linkId);
}

/**
 * Mints a relay token for one of the account's links (`relay_token`, `docs/RELAY.md`): the only
 * thing the relay is ever shown, good there alone and for a few minutes. Every token also says
 * whether the link is still live, so a device learns of a removal from the server itself, and a
 * "no such pairing" answer says it is not. Null when signed out or the server gave no answer about
 * the link (unreachable, another error, or a token that cannot be read); the relay link then asks
 * again, and serves for a bounded time only (`LIVE_ANSWER_GRACE_MS`).
 */
export function relayTokens(deps: RelayTokenDeps): (linkId: string) => Promise<RelayGrant | null> {
  return async (linkId) => {
    if (!deps.signedIn()) return null;
    const answer = await deps.rpc('relay_token', { p_id: linkId }).catch((): RpcResult => ({ data: null, error: { code: 'unreachable', message: '' } }));
    if (answer.error?.code === NO_SUCH_PAIRING) return { token: null, live: false };
    const token = (answer.data as { token?: unknown } | null)?.token;
    const live = typeof token === 'string' && token !== '' ? listsLink(token, linkId) : null;
    if (answer.error || typeof token !== 'string' || live === null) {
      console.warn('[relay] no relay token', { code: answer.error?.code ?? 'bad-answer' });
      return null;
    }
    return live ? { token, live: true } : { token, live: false };
  };
}
