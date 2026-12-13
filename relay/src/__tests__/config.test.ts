// @vitest-environment node
import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/lookup-credential.json' with { type: 'json' };
import tokenVector from '../__vectors__/relay-token.json' with { type: 'json' };
import { readConfig } from '../config.ts';

const BASE = { RELAY_TOKEN_PUBLIC_KEY: tokenVector.public_key };

describe('the relay token setting', () => {
  it('is required, as an Ed25519 public key', () => {
    expect(readConfig(BASE).tokenKey.asymmetricKeyType).toBe('ed25519');
    expect(() => readConfig({})).toThrow(/RELAY_TOKEN_PUBLIC_KEY is required/);
    expect(() => readConfig({ RELAY_TOKEN_PUBLIC_KEY: 'nope' })).toThrow(/RELAY_TOKEN_PUBLIC_KEY must be/);
  });

  it('needs no backend address: the relay asks the backend nothing', () => {
    expect(Object.keys(readConfig(BASE)).filter((k) => /appwrite|access|recheck/i.test(k))).toEqual([]);
  });
});

describe('the lookup settings', () => {
  it('take no lookups without a key, and lookups of a minute at most by default', () => {
    expect(readConfig(BASE)).toMatchObject({ lookupKey: null, lookupMaxMs: 60_000 });
  });

  it('read the public key and the longest life', () => {
    const config = readConfig({ ...BASE, RELAY_LOOKUP_PUBLIC_KEY: vector.public_key, RELAY_LOOKUP_MAX_MS: '5000' });
    expect(config.lookupKey?.asymmetricKeyType).toBe('ed25519');
    expect(config.lookupMaxMs).toBe(5_000);
  });

  it('refuse to start with a key that is not one', () => {
    expect(() => readConfig({ ...BASE, RELAY_LOOKUP_PUBLIC_KEY: 'nope' })).toThrow(/RELAY_LOOKUP_PUBLIC_KEY/);
  });
});
