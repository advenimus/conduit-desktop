import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apnsKey, ed25519SigningKey, providerTokens, signLookupCredential } from '../../src/api/push/keys.ts';

const vector = JSON.parse(readFileSync(new URL('../../../relay/src/__vectors__/lookup-credential.json', import.meta.url), 'utf8')) as {
  private_key_pkcs8_base64: string;
  public_key: string;
  claims: { u: string; h: string; l: string; exp: number };
  credential: string;
};

/** A throwaway APNs-style key made for each test run; never a real one. */
function throwawayApnsKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { pem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicKey };
}

const part = (token: string, i: number) => JSON.parse(Buffer.from(token.split('.')[i]!, 'base64url').toString('utf8'));

describe('the lookup credential the server signs', () => {
  it('is exactly the pinned vector the relay checks', () => {
    const key = ed25519SigningKey(vector.private_key_pkcs8_base64)!;
    const { u, h, l, exp } = vector.claims;
    expect(signLookupCredential({ userId: u, hostId: h, linkId: l, expiresAt: exp * 1000 }, key)).toBe(vector.credential);
  });

  it('reads its key around stray spaces', () => {
    expect(ed25519SigningKey(`  ${vector.private_key_pkcs8_base64}\n`)?.asymmetricKeyType).toBe('ed25519');
  });

  it('is signed only with a key set as one Ed25519 key', () => {
    expect(ed25519SigningKey(undefined)).toBeNull();
    expect(ed25519SigningKey('')).toBeNull();
    expect(ed25519SigningKey('bm90IGEga2V5')).toBeNull();
    const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    expect(ed25519SigningKey(ec)).toBeNull();
  });
});

describe('the APNs provider token', () => {
  it('is an ES256 token with the key id and team that APNs checks', () => {
    const { pem, publicKey } = throwawayApnsKey();
    const tokens = providerTokens({ key: apnsKey(pem)!, keyId: 'ABC123DEFG', teamId: 'TEAM123456' });
    const token = tokens.current(1_800_000_000);
    expect(part(token, 0)).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(part(token, 1)).toEqual({ iss: 'TEAM123456', iat: 1_800_000_000 });
    const [h, c, s] = token.split('.') as [string, string, string];
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('is reused for 40 minutes, then made afresh, and made afresh at once when APNs refused it', () => {
    const tokens = providerTokens({ key: apnsKey(throwawayApnsKey().pem)!, keyId: 'K', teamId: 'T' });
    const first = tokens.current(1_000);
    expect(tokens.current(1_000 + 40 * 60 - 1)).toBe(first);
    const second = tokens.current(1_000 + 40 * 60);
    expect(part(second, 1).iat).toBe(1_000 + 40 * 60);
    tokens.refused();
    expect(part(tokens.current(1_000 + 40 * 60 + 1), 1).iat).toBe(1_000 + 40 * 60 + 1);
  });

  it('reads the .p8 text, that text as base64, and either with stray spaces', () => {
    const { pem } = throwawayApnsKey();
    expect(apnsKey(pem)?.asymmetricKeyType).toBe('ec');
    expect(apnsKey(Buffer.from(pem).toString('base64'))?.asymmetricKeyType).toBe('ec');
    expect(apnsKey(`  ${pem}  `)?.asymmetricKeyType).toBe('ec');
    expect(apnsKey(` ${Buffer.from(pem).toString('base64')} `)?.asymmetricKeyType).toBe('ec');
  });

  it('reads only a P-256 key', () => {
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    expect(apnsKey(p384)).toBeNull();
    expect(apnsKey(undefined)).toBeNull();
    expect(apnsKey('-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----')).toBeNull();
    const ed = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    expect(apnsKey(ed)).toBeNull();
  });
});
