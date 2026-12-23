import { relayTokens } from '../../../electron/services/relay/relay-token.ts';
import type { Issuer } from './token-issuer.ts';

/** The desktop's own token minting, with the test issuer standing in for the server's `relay_token`. */
export function mintFrom(issuer: Issuer, user: string) {
  return relayTokens({ signedIn: () => true, rpc: async (_fn, args) => ({ data: { token: issuer.token(user, String(args.p_id)) }, error: null }) });
}
