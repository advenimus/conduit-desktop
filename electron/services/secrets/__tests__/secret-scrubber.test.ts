// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SecretScrubber } from '../secret-scrubber.js';

const VALUE = 'open sesame/42!';

function vaultWith(password: string) {
  return {
    isUnlocked: () => true,
    listEntries: () => [{ id: 'c1', name: 'Router admin', entry_type: 'credential', config: {}, updated_at: '2026-01-01T00:00:00.000Z' }],
    getEntry: () => ({ password, private_key: null }),
  };
}

describe('scrubbing a value out of what an agent reads', () => {
  it('replaces the value as typed, percent-encoded and form-encoded', () => {
    const scrubber = new SecretScrubber();
    const vault = vaultWith(VALUE);
    const text = `typed ${VALUE} | url ?pw=${encodeURIComponent(VALUE)} | form ?pw=open+sesame%2F42%21`;
    expect(scrubber.scrub(vault, text)).toBe('typed [credential: Router admin] | url ?pw=[credential: Router admin] | form ?pw=[credential: Router admin]');
  });

  it('leaves a value shorter than 6 characters as it is, encoded or not', () => {
    const scrubber = new SecretScrubber();
    expect(scrubber.scrub(vaultWith('a b'), 'a b a+b a%20b')).toBe('a b a+b a%20b');
  });
});
