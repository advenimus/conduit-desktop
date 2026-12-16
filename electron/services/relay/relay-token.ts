import type { RpcResult } from '../pairing/pairing-service.js';

/** A relay token, and whether the server signed it while the link was live. */
export interface RelayGrant {
  token: string;
  /** The token's `links` lists the link: false once the pairing was removed or its code lapsed. */
  live: boolean;
}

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
 * whether the link is still live, so a device learns of a removal from the server itself. Null when
 * signed out or the server gave none; the relay link then waits and asks again.
 */
export function relayTokens(deps: RelayTokenDeps): (linkId: string) => Promise<RelayGrant | null> {
  return async (linkId) => {
    if (!deps.signedIn()) return null;
    const answer = await deps.rpc('relay_token', { p_id: linkId }).catch((): RpcResult => ({ data: null, error: { code: 'unreachable', message: '' } }));
    const token = (answer.data as { token?: unknown } | null)?.token;
    const live = typeof token === 'string' && token !== '' ? listsLink(token, linkId) : null;
    if (answer.error || typeof token !== 'string' || live === null) {
      console.warn('[relay] no relay token', { code: answer.error?.code ?? 'bad-answer' });
      return null;
    }
    return { token, live };
  };
}
