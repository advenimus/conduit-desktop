import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { signClaims, throwawayKey } from '../../src/__tests__/token-issuer.ts';
import type { PairSpec } from './messages.ts';

export interface TokenKey {
  privateKey: KeyObject;
  /** As the relay's RELAY_TOKEN_PUBLIC_KEY reads it. */
  publicKey: string;
}

/** The Ed25519 private key from `--token-key` (PKCS#8 DER as base64); null when it is not one. */
export function readTokenKey(base64: string): TokenKey | null {
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8' });
    if (privateKey.asymmetricKeyType !== 'ed25519') return null;
    return { privateKey, publicKey: createPublicKey(privateKey).export({ format: 'jwk' }).x as string };
  } catch {
    return null;
  }
}

export const makeTokenKey = (): TokenKey => throwawayKey();

/** One relay token per link, as the server signs it now; a pair's host and remote share their link's. */
export function mintTokens(specs: PairSpec[], key: TokenKey, lifetimeSeconds: number, nowMs = Date.now()): Record<string, string> {
  const iat = Math.floor(nowMs / 1000);
  const tokens: Record<string, string> = {};
  for (const { userId, hostId, linkId } of specs) {
    const claims = { u: userId, l: linkId, scope: 'relay', iat, exp: iat + lifetimeSeconds, pairing_allowed: true, links: [{ id: linkId, host_id: hostId }] };
    tokens[linkId] = signClaims(claims, key.privateKey);
  }
  return tokens;
}
