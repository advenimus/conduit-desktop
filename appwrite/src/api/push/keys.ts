import { createPrivateKey, type KeyObject, sign } from 'node:crypto';

/** What a lookup credential says: whose link, at which host, until when (ms). */
export interface LookupClaims {
  userId: string;
  hostId: string;
  linkId: string;
  expiresAt: number;
}

const LOOKUP_DOMAIN = 'conduit-lookup-v1.';
/** APNs takes a provider token for up to an hour and refuses one renewed more than every 20 minutes. */
const PROVIDER_TOKEN_SECONDS = 40 * 60;

function privateKey(der: Buffer | string, format: 'der' | 'pem'): KeyObject | null {
  try {
    return format === 'der' ? createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }) : createPrivateKey({ key: der, format: 'pem' });
  } catch {
    return null;
  }
}

/** The lookup signing key from its function secret: an Ed25519 PKCS#8 key as base64. Null when unset or not one. */
export function lookupSigningKey(raw: string | undefined): KeyObject | null {
  const text = raw?.trim();
  if (!text) return null;
  const key = privateKey(Buffer.from(text, 'base64'), 'der');
  return key?.asymmetricKeyType === 'ed25519' ? key : null;
}

/**
 * A credential that lets a paired phone's notification extension join its link as a lookup, checked
 * by the relay with the public half (`relay/src/lookup-credential.ts`).
 */
export function signLookupCredential(claims: LookupClaims, key: KeyObject): string {
  const body = { u: claims.userId, h: claims.hostId, l: claims.linkId, exp: Math.floor(claims.expiresAt / 1000) };
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(LOOKUP_DOMAIN + payload), key).toString('base64url')}`;
}

/** The team's APNs key from its function secret: the .p8 file's text, or that text as base64. Null when unset or not a P-256 key. */
export function apnsKey(raw: string | undefined): KeyObject | null {
  const text = raw?.trim();
  if (!text) return null;
  const pem = text.includes('-----BEGIN') ? text : Buffer.from(text, 'base64').toString('utf8');
  const key = privateKey(pem, 'pem');
  return key?.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : null;
}

export interface ProviderTokens {
  /** A token good now, reused while it is fresh enough. */
  current(nowSeconds: number): string;
  /** APNs refused the token: the next one is made afresh. */
  refused(): void;
}

/** ES256 provider tokens for APNs, signed with the team's key. */
export function providerTokens(opts: { key: KeyObject; keyId: string; teamId: string }): ProviderTokens {
  let kept: { token: string; at: number } | null = null;
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return {
    current(nowSeconds) {
      if (kept && nowSeconds - kept.at < PROVIDER_TOKEN_SECONDS) return kept.token;
      const signed = `${b64({ alg: 'ES256', kid: opts.keyId })}.${b64({ iss: opts.teamId, iat: nowSeconds })}`;
      const signature = sign('sha256', Buffer.from(signed), { key: opts.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      kept = { token: `${signed}.${signature}`, at: nowSeconds };
      return kept.token;
    },
    refused() {
      kept = null;
    },
  };
}
