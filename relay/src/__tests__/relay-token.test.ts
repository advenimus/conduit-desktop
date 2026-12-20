// @vitest-environment node
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/relay-token.json' with { type: 'json' };
import { readRelayToken, RELAY_TOKEN_MAX_SECONDS } from '../relay-token.ts';
import { ed25519PublicKey } from '../signed-token.ts';
import { signClaims } from './token-issuer.ts';

const KEY = ed25519PublicKey(vector.public_key)!;
const PRIVATE = createPrivateKey({ key: Buffer.from(vector.private_key_pkcs8_base64, 'base64'), format: 'der', type: 'pkcs8' });
const BEFORE_EXPIRY = vector.claims.exp * 1000 - 1;
const { u, l, iat, exp } = vector.claims;
const HOST = vector.claims.links[0]!.host_id;

describe('a relay token', () => {
  it('reads the user, the link, its host while live, the plan and its times from the pinned vectors', () => {
    expect(readRelayToken(vector.token, KEY, BEFORE_EXPIRY)).toEqual({
      userId: u, linkId: l, hostId: HOST, pairingAllowed: true, issuedAt: iat * 1000, expiresAt: exp * 1000,
    });
    expect(readRelayToken(vector.removed_token, KEY, BEFORE_EXPIRY)).toMatchObject({ linkId: l, hostId: null });
  });

  it('is refused from its expiry on', () => {
    expect(readRelayToken(vector.token, KEY, exp * 1000)).toBeNull();
  });

  it('is refused when signed by another key, for another purpose, or changed', () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    expect(readRelayToken(signClaims(vector.claims, other), KEY, BEFORE_EXPIRY)).toBeNull();
    expect(readRelayToken(signClaims(vector.claims, PRIVATE, 'conduit-lookup-v1.'), KEY, BEFORE_EXPIRY)).toBeNull();
    const [, sig] = vector.token.split('.') as [string, string];
    const longer = Buffer.from(JSON.stringify({ ...vector.claims, exp: exp + 1 })).toString('base64url');
    expect(readRelayToken(`${longer}.${sig}`, KEY, BEFORE_EXPIRY)).toBeNull();
  });

  it('is never an Appwrite JWT or a lookup credential, even one signed by the same key', () => {
    const jwtShaped = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ userId: u, exp })).toString('base64url')}.sig`;
    expect(readRelayToken(jwtShaped, KEY, BEFORE_EXPIRY)).toBeNull();
    expect(readRelayToken(signClaims({ u, h: HOST, l, exp }, PRIVATE, 'conduit-lookup-v1.'), KEY, BEFORE_EXPIRY)).toBeNull();
  });

  it('is refused without the relay scope', () => {
    const { scope: _scope, ...unscoped } = vector.claims;
    for (const claims of [unscoped, { ...vector.claims, scope: 'account' }, { ...vector.claims, scope: ['relay'] }]) {
      expect(readRelayToken(signClaims(claims, PRIVATE), KEY, BEFORE_EXPIRY)).toBeNull();
    }
  });

  it(`is refused when it lives longer than ${RELAY_TOKEN_MAX_SECONDS} seconds or ends before it starts`, () => {
    expect(readRelayToken(signClaims({ ...vector.claims, iat: exp - RELAY_TOKEN_MAX_SECONDS }, PRIVATE), KEY, BEFORE_EXPIRY)).not.toBeNull();
    expect(readRelayToken(signClaims({ ...vector.claims, iat: exp - RELAY_TOKEN_MAX_SECONDS - 1 }, PRIVATE), KEY, BEFORE_EXPIRY)).toBeNull();
    expect(readRelayToken(signClaims({ ...vector.claims, iat: exp }, PRIVATE), KEY, BEFORE_EXPIRY)).toBeNull();
  });

  it('is refused when a claim is missing or not the shape the server writes', () => {
    const c = vector.claims;
    const link = c.links[0]!;
    for (const claims of [
      { ...c, u: undefined },
      { ...c, l: undefined },
      { ...c, iat: undefined },
      { ...c, exp: undefined },
      { ...c, pairing_allowed: undefined },
      { ...c, links: undefined },
      { ...c, u: u.toUpperCase() },
      { ...c, l: 'not-a-uuid' },
      { ...c, exp: String(exp) },
      { ...c, iat: iat + 0.5 },
      { ...c, pairing_allowed: 'true' },
      { ...c, links: [link, link] },
      { ...c, links: [{ ...link, id: u }] },
      { ...c, links: [{ ...link, host_id: 'x' }] },
      { ...c, links: [link.id] },
      { ...c, links: {} },
      [c],
      'null',
      '{',
    ]) {
      expect(readRelayToken(signClaims(claims, PRIVATE), KEY, BEFORE_EXPIRY)).toBeNull();
    }
  });
});
