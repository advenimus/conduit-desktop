// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { RpcResult } from '../../pairing/pairing-service.js';
import { relayTokens } from '../relay-token.js';

const LINK = '5f0c3c1e-6a3b-4a51-9a49-1f1b3d6a2c11';
const OTHER = '0b9a6a8e-2a41-4c39-8f0a-3d2e4f5a6b7c';
const SIG = 'A'.repeat(86);

/** A relay token as the server shapes it; the signature is only for the relay to check. */
function token(claims: Record<string, unknown>): string {
  return `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${SIG}`;
}

const live = token({ u: 'u1', l: LINK, scope: 'relay', iat: 1, exp: 301, pairing_allowed: true, links: [{ id: LINK, host_id: OTHER }] });
const removed = token({ u: 'u1', l: LINK, scope: 'relay', iat: 1, exp: 301, pairing_allowed: true, links: [] });

const answering = (t: unknown) => vi.fn(async (): Promise<RpcResult> => ({ data: { token: t, expires_at: '2026-12-12T00:05:00Z' }, error: null }));

describe('minting a relay token for a link', () => {
  it("asks the server for a token for that link, never the account's session", async () => {
    const rpc = answering(live);
    expect(await relayTokens({ signedIn: () => true, rpc })(LINK)).toEqual({ token: live, live: true });
    expect(rpc).toHaveBeenCalledWith('relay_token', { p_id: LINK });
  });

  it('says the link is gone when the server signs a token that no longer lists it', async () => {
    expect(await relayTokens({ signedIn: () => true, rpc: answering(removed) })(LINK)).toEqual({ token: removed, live: false });
  });

  it('has none while signed out, without asking', async () => {
    const rpc = vi.fn();
    expect(await relayTokens({ signedIn: () => false, rpc })(LINK)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('says the link is gone when the server has no such pairing for the account', async () => {
    const rpc = vi.fn(async (): Promise<RpcResult> => ({ data: null, error: { code: 'P0002', message: 'no such pairing' } }));
    expect(await relayTokens({ signedIn: () => true, rpc })(LINK)).toEqual({ token: null, live: false });
  });

  it('has none when the server refuses otherwise, cannot be reached or answers oddly', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answers: (() => Promise<RpcResult>)[] = [
      async () => ({ data: null, error: { code: '55000', message: 'the relay is not set up on this server' } }),
      async () => ({ data: null, error: { code: '401', message: 'unauthorized' } }),
      async () => Promise.reject(new Error('offline')),
      async () => ({ data: { token: 5 }, error: null }),
      async () => ({ data: null, error: null }),
      async () => ({ data: { token: 'claims.sig' }, error: null }),
      async () => ({ data: { token: token({ l: OTHER, links: [] }) }, error: null }),
      async () => ({ data: { token: token({ l: LINK }) }, error: null }),
    ];
    for (const rpc of answers) expect(await relayTokens({ signedIn: () => true, rpc })(LINK)).toBeNull();
    warn.mockRestore();
  });
});
