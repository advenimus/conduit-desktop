// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { jwtClaims } from '../jwt-claims.ts';
import { parseLinkRequest, parseRevokeRequest } from '../link-request.ts';
import { testJwt } from './fake-appwrite.ts';

const HOST = '0b6f1c1e-6d0a-4a59-9d55-0a4f3c2b1a90';
const LINK = 'f3a1d2c4-1b2c-4d5e-8f90-123456789abc';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ1In0.c2ln';
const url = (q: string, path = '/v1/relay/link') => `${path}?${q}`;

describe('reading a link upgrade', () => {
  it('reads host, link, role and the bearer session', () => {
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=remote`), `Bearer ${JWT}`, '/v1/relay')).toEqual({
      hostId: HOST,
      linkId: LINK,
      role: 'remote',
      jwt: JWT,
    });
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=host`), `Bearer ${JWT}`, '/v1/relay')?.role).toBe('host');
  });

  it('reads a lookup with its credential, never as a session', () => {
    const credential = 'eyJ1IjoiYSJ9.c2ln';
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), `Bearer ${credential}`, '/v1/relay')).toEqual({
      hostId: HOST,
      linkId: LINK,
      role: 'lookup',
      jwt: null,
      credential,
    });
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), `Bearer ${JWT}`, '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), 'Bearer a b', '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), `Bearer ${'a'.repeat(1200)}.b`, '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), undefined, '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), [`Bearer ${credential}`], '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=lookup`), `Basic Bearer ${credential}`, '/v1/relay')?.credential).toBeNull();
    expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=remote`), `Bearer ${credential}`, '/v1/relay')?.credential).toBeUndefined();
  });

  it('is not a link request on another path, or without both ids as lowercase uuids and a known role', () => {
    const refused = [
      url(`host=${HOST}&link=${LINK}&role=host`, '/v1/relay/health'),
      url(`host=${HOST}&link=${LINK}&role=host`, '/v1/relay/link/x'),
      url(`host=${HOST}&link=${LINK}&role=host`, '/relay/link'),
      url(`link=${LINK}&role=host`),
      url(`host=${HOST}&role=host`),
      url(`host=${HOST}&link=${LINK}`),
      url(`host=${HOST}&link=${LINK}&role=admin`),
      url(`host=${HOST.toUpperCase()}&link=${LINK}&role=host`),
      url(`host=${HOST}x&link=${LINK}&role=host`),
      url(`host=x${HOST}&link=${LINK}&role=host`),
      url(`host=${HOST}&link=${LINK.slice(1)}&role=host`),
      'http://[bad',
    ];
    for (const raw of refused) expect(parseLinkRequest(raw, `Bearer ${JWT}`, '/v1/relay'), raw).toBeNull();
  });

  it('has no session for a missing, non-bearer, malformed or oversized token', () => {
    const q = url(`host=${HOST}&link=${LINK}&role=host`);
    const sessions = [undefined, ['Bearer a.b.c'], JWT, `Basic ${JWT}`, 'Bearer ', 'Bearer a.b', `Bearer ${JWT}.d`, 'Bearer a.b.c d', 'Bearer a.b.c\n', 'Bearer a.b+.c', 'xBearer a.b.c', 'bearer a.b.c'];
    for (const s of sessions) expect(parseLinkRequest(q, s as string | undefined, '/v1/relay')?.jwt, String(s)).toBeNull();
    const longest = `a.${'b'.repeat(4092)}.c`;
    expect(longest.length).toBe(4096);
    expect(parseLinkRequest(q, `Bearer ${longest}`, '/v1/relay')?.jwt).toBe(longest);
    expect(parseLinkRequest(q, `Bearer a${longest}`, '/v1/relay')?.jwt).toBeNull();
  });
});

describe('reading what a JWT claims', () => {
  it('reads the user and the expiry in ms', () => {
    const jwt = testJwt('user-1', { expiresInSeconds: 60 });
    const claims = jwtClaims(jwt);
    expect(claims?.userId).toBe('user-1');
    expect(claims!.expiresAt % 1000).toBe(0);
    expect(Math.abs(claims!.expiresAt - (Date.now() + 60_000))).toBeLessThan(1_500);
  });

  it('has nothing for a token without a readable user and numeric expiry', () => {
    const part = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
    const bad = [
      'nodots',
      `h.${part('not json')}.s`,
      `h.${part(null)}.s`,
      `h.${part(42)}.s`,
      `h.${part({ exp: 1 })}.s`,
      `h.${part({ userId: '', exp: 1 })}.s`,
      `h.${part({ userId: 7, exp: 1 })}.s`,
      `h.${part({ userId: 'u' })}.s`,
      `h.${part({ userId: 'u', exp: '1' })}.s`,
      `h.${part({ userId: 'u', exp: null })}.s`,
    ];
    for (const jwt of bad) expect(jwtClaims(jwt), jwt).toBeNull();
    expect(jwtClaims(`h.${part({ userId: 'u', exp: 2 })}`)).toEqual({ userId: 'u', expiresAt: 2000 });
  });
});

describe('reading a revoke', () => {
  it('reads the link id and the bearer session of a POST to the revoke path', () => {
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, `Bearer ${JWT}`, '/v1/relay')).toEqual({ linkId: LINK, jwt: JWT });
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, undefined, '/v1/relay')).toEqual({ linkId: LINK, jwt: null });
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, 'Basic abc', '/v1/relay')).toEqual({ linkId: LINK, jwt: null });
  });

  it('is not a revoke for another method or path, or without a lowercase uuid link id', () => {
    const refused: [string | undefined, string][] = [
      ['GET', `/v1/relay/revoke?link=${LINK}`],
      [undefined, `/v1/relay/revoke?link=${LINK}`],
      ['POST', `/v1/relay/link?link=${LINK}`],
      ['POST', `/relay/revoke?link=${LINK}`],
      ['POST', '/v1/relay/revoke'],
      ['POST', `/v1/relay/revoke?link=${LINK.toUpperCase()}`],
      ['POST', `/v1/relay/revoke?link=${LINK}x`],
      ['POST', 'http://[bad'],
    ];
    for (const [method, url] of refused) expect(parseRevokeRequest(method, url, `Bearer ${JWT}`, '/v1/relay'), `${method} ${url}`).toBeNull();
  });
});
