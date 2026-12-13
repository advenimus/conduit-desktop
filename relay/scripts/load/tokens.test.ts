// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readRelayToken } from '../../src/relay-token.ts';
import { ed25519PublicKey } from '../../src/signed-token.ts';
import { makeTokenKey, mintTokens } from './tokens.ts';

const [U1, H1, H2, L1, L2] = Array.from({ length: 5 }, () => randomUUID());

describe('mintTokens', () => {
  it('signs one token per link that the relay reads with the public key', () => {
    const key = makeTokenKey();
    const specs = [
      { index: 0, userId: U1, hostId: H1, linkId: L1 },
      { index: 1, userId: U1, hostId: H2, linkId: L2 },
    ];
    const now = Date.now();
    const tokens = mintTokens(specs, key, 300, now);
    const publicKey = ed25519PublicKey(key.publicKey)!;
    expect(Object.keys(tokens).sort()).toEqual([L1, L2].sort());
    expect(readRelayToken(tokens[L2], publicKey, now)).toMatchObject({ userId: U1, linkId: L2, hostId: H2, pairingAllowed: true });
    expect(readRelayToken(tokens[L1], publicKey, now + 301_000)).toBeNull();
  });
});
