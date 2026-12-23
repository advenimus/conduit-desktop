// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseLinkRequest, parseRevokeRequest } from '../link-request.ts';

const HOST = '0b6f1c1e-6d0a-4a59-9d55-0a4f3c2b1a90';
const LINK = 'f3a1d2c4-1b2c-4d5e-8f90-123456789abc';
const SIG = 'S'.repeat(86);
const TOKEN = `eyJ1IjoiYSJ9.${SIG}`;
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ1In0.c2ln';
const url = (q: string, path = '/v1/relay/link') => `${path}?${q}`;

describe('reading a link upgrade', () => {
  it('reads host, link, role and the bearer token, for a lookup too', () => {
    for (const role of ['host', 'remote', 'lookup'] as const) {
      expect(parseLinkRequest(url(`host=${HOST}&link=${LINK}&role=${role}`), `Bearer ${TOKEN}`, '/v1/relay')).toEqual({ hostId: HOST, linkId: LINK, role, token: TOKEN });
    }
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
    for (const raw of refused) expect(parseLinkRequest(raw, `Bearer ${TOKEN}`, '/v1/relay'), raw).toBeNull();
  });

  it('has no token for a missing, non-bearer, malformed or oversized one, or an Appwrite JWT', () => {
    const q = url(`host=${HOST}&link=${LINK}&role=host`);
    const tokens = [
      undefined, [`Bearer ${TOKEN}`], TOKEN, `Basic ${TOKEN}`, 'Bearer ', `Bearer ${JWT}`, `Bearer ${TOKEN}.d`, `Bearer ${TOKEN} d`,
      `Bearer ${TOKEN}\n`, `Bearer a+.${SIG}`, `xBearer ${TOKEN}`, `bearer ${TOKEN}`, `Bearer a.${SIG}x`, `Basic Bearer ${TOKEN}`,
    ];
    for (const t of tokens) expect(parseLinkRequest(q, t as string | undefined, '/v1/relay')?.token, String(t)).toBeNull();
    const longest = `${'a'.repeat(1024)}.${SIG}`;
    expect(parseLinkRequest(q, `Bearer ${longest}`, '/v1/relay')?.token).toBe(longest);
    expect(parseLinkRequest(q, `Bearer a${longest}`, '/v1/relay')?.token).toBeNull();
  });
});

describe('reading a revoke', () => {
  it('reads the link id and the bearer token of a POST to the revoke path', () => {
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, `Bearer ${TOKEN}`, '/v1/relay')).toEqual({ linkId: LINK, token: TOKEN });
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, undefined, '/v1/relay')).toEqual({ linkId: LINK, token: null });
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, 'Basic abc', '/v1/relay')).toEqual({ linkId: LINK, token: null });
    expect(parseRevokeRequest('POST', `/v1/relay/revoke?link=${LINK}`, `Bearer ${JWT}`, '/v1/relay')).toEqual({ linkId: LINK, token: null });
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
    for (const [method, url] of refused) expect(parseRevokeRequest(method, url, `Bearer ${TOKEN}`, '/v1/relay'), `${method} ${url}`).toBeNull();
  });
});
