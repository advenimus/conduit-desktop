// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { RpcResult } from '../../pairing/pairing-service.js';
import { relayTokens } from '../relay-token.js';

describe('minting a relay token for a link', () => {
  it("asks the server for a token for that link, never the account's session", async () => {
    const rpc = vi.fn(async (): Promise<RpcResult> => ({ data: { token: 'claims.sig', expires_at: '2026-12-12T00:05:00Z' }, error: null }));
    expect(await relayTokens({ signedIn: () => true, rpc })('l1')).toBe('claims.sig');
    expect(rpc).toHaveBeenCalledWith('relay_token', { p_id: 'l1' });
  });

  it('has none while signed out, without asking', async () => {
    const rpc = vi.fn();
    expect(await relayTokens({ signedIn: () => false, rpc })('l1')).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('has none when the server refuses, cannot be reached or answers oddly', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answers: (() => Promise<RpcResult>)[] = [
      async () => ({ data: null, error: { code: 'P0002', message: 'no such pairing' } }),
      async () => Promise.reject(new Error('offline')),
      async () => ({ data: { token: 5 }, error: null }),
      async () => ({ data: null, error: null }),
    ];
    for (const rpc of answers) expect(await relayTokens({ signedIn: () => true, rpc })('l1')).toBeNull();
    warn.mockRestore();
  });
});
