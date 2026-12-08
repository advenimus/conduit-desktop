// @vitest-environment node
import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/lookup-credential.json' with { type: 'json' };
import { readConfig } from '../config.ts';

const BASE = { APPWRITE_ENDPOINT: 'http://appwrite/v1', APPWRITE_PROJECT_ID: 'p' };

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
