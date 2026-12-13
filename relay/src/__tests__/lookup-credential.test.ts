// @vitest-environment node
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/lookup-credential.json' with { type: 'json' };
import { readLookupCredential } from '../lookup-credential.ts';
import { ed25519PublicKey } from '../signed-token.ts';

const KEY = ed25519PublicKey(vector.public_key)!;
const BEFORE_EXPIRY = vector.claims.exp * 1000 - 1;
const PRIVATE = createPrivateKey({ key: Buffer.from(vector.private_key_pkcs8_base64, 'base64'), format: 'der', type: 'pkcs8' });

function credential(claims: unknown, key = PRIVATE, domain = 'conduit-lookup-v1.'): string {
  const payload = Buffer.from(typeof claims === 'string' ? claims : JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(domain + payload), key).toString('base64url')}`;
}

describe('a lookup credential', () => {
  it('reads the user, host and link of the pinned vector, and when it runs out', () => {
    expect(readLookupCredential(vector.credential, KEY, BEFORE_EXPIRY)).toEqual({
      userId: vector.claims.u,
      hostId: vector.claims.h,
      linkId: vector.claims.l,
      expiresAt: vector.claims.exp * 1000,
    });
  });

  it('is refused from its expiry on', () => {
    expect(readLookupCredential(vector.credential, KEY, vector.claims.exp * 1000)).toBeNull();
  });

  it('is refused when signed by another key, or the signature or payload changed', () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    expect(readLookupCredential(credential(vector.claims, other), KEY, BEFORE_EXPIRY)).toBeNull();
    const [payload, sig] = vector.credential.split('.') as [string, string];
    const flipped = `${sig.slice(0, 10)}${sig[10] === 'A' ? 'B' : 'A'}${sig.slice(11)}`;
    expect(readLookupCredential(`${payload}.${flipped}`, KEY, BEFORE_EXPIRY)).toBeNull();
    const longer = Buffer.from(JSON.stringify({ ...vector.claims, exp: vector.claims.exp + 1 })).toString('base64url');
    expect(readLookupCredential(`${longer}.${sig}`, KEY, BEFORE_EXPIRY)).toBeNull();
  });

  it('is refused when its signature covers another purpose than a lookup', () => {
    expect(readLookupCredential(credential(vector.claims, PRIVATE, 'conduit-other-v1.'), KEY, BEFORE_EXPIRY)).toBeNull();
    expect(readLookupCredential(credential(vector.claims, PRIVATE, ''), KEY, BEFORE_EXPIRY)).toBeNull();
  });

  it('is refused when a claim is missing or not the shape the server writes', () => {
    const { u, h, l, exp } = vector.claims;
    for (const claims of [
      { h, l, exp },
      { u, l, exp },
      { u, h, exp },
      { u, h, l },
      { u: u.toUpperCase(), h, l, exp },
      { u, h: 'not-a-uuid', l, exp },
      { u, h: `x${h}`, l, exp },
      { u, h, l: `${l} `, exp },
      { u, h, l, exp: String(exp) },
      { u, h, l, exp: exp + 0.5 },
      { u: [u], h, l, exp },
      { u, h: [h], l, exp },
      { u, h, l: [l], exp },
      [u, h, l, exp],
      'null',
      '{',
    ]) {
      expect(readLookupCredential(credential(claims), KEY, BEFORE_EXPIRY)).toBeNull();
    }
  });

  it('is refused when it is not two base64url parts of a sane size', () => {
    const [payload, sig] = vector.credential.split('.') as [string, string];
    for (const token of ['', ` ${vector.credential}`, `+${vector.credential}`, payload, `${payload}.`, `.${sig}`, `${payload}.${sig}.x`, `${payload}.${sig}=`, `${payload}+.${sig}`, `${'a'.repeat(2000)}.${sig}`]) {
      expect(readLookupCredential(token, KEY, BEFORE_EXPIRY)).toBeNull();
    }
  });

  it('reads a public key only as 32 bytes of base64url', () => {
    expect(ed25519PublicKey(undefined)).toBeNull();
    expect(ed25519PublicKey('')).toBeNull();
    expect(ed25519PublicKey('abc')).toBeNull();
    expect(ed25519PublicKey(`${vector.public_key}AA`)).toBeNull();
    expect(ed25519PublicKey(` ${vector.public_key} `)).not.toBeNull();
  });
});
