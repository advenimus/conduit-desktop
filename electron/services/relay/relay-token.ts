import type { RpcResult } from '../pairing/pairing-service.js';

export interface RelayTokenDeps {
  signedIn(): boolean;
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
}

/**
 * Mints a relay token for one of the account's links (`relay_token`, `docs/RELAY.md`): the only
 * thing the relay is ever shown, good there alone and for a few minutes. Null when signed out or the
 * server gave none; the relay link then waits and asks again.
 */
export function relayTokens(deps: RelayTokenDeps): (linkId: string) => Promise<string | null> {
  return async (linkId) => {
    if (!deps.signedIn()) return null;
    const answer = await deps.rpc('relay_token', { p_id: linkId }).catch((): RpcResult => ({ data: null, error: { code: 'unreachable', message: '' } }));
    const token = (answer.data as { token?: unknown } | null)?.token;
    if (answer.error || typeof token !== 'string' || token === '') {
      console.warn('[relay] no relay token', { code: answer.error?.code ?? 'bad-answer' });
      return null;
    }
    return token;
  };
}
