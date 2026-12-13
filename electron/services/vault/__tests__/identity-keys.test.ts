// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { identityFingerprint } from '../identity-codes.js';
import { createIdentityKeys, IdentityKeyRefusedError } from '../identity-keys.js';
import type { IdentityPinStore } from '../identity-pin-store.js';
import { generateIdentityKeyPair } from '../team-crypto.js';

function memoryPins(): IdentityPinStore {
  const pins = new Map<string, string>();
  return {
    get: async (account, userId) => pins.get(`${account}/${userId}`) ?? null,
    set: async (account, userId, key) => void pins.set(`${account}/${userId}`, key),
  };
}

const own = generateIdentityKeyPair().publicDer;
const b64 = (der: Buffer) => der.toString('base64');

function keysWith(listed: Record<string, Buffer[]>) {
  const refused = vi.fn();
  const keys = createIdentityKeys({
    pins: memoryPins(),
    account: () => 'me',
    ownPublic: async () => own,
    activeKeys: async (userId) => (listed[userId] ?? []).map(b64),
    refused,
  });
  return { keys, refused };
}

describe('which key a vault key is wrapped to', () => {
  it('is your own identity key for you, whatever the server lists', async () => {
    const { keys } = keysWith({ me: [generateIdentityKeyPair().publicDer] });
    expect(await keys.keyFor('me', 'You', { kind: 'member' })).toEqual(own);
    expect(await keys.status('me')).toEqual({ userId: 'me', state: 'trusted', fingerprint: identityFingerprint(own) });
  });

  it('uses the first key listed when a person lists more than one and none is trusted, as older apps do, and pins it', async () => {
    const [k1, k2] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys, refused } = keysWith({ bob: [k1, k2] });
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'new', fingerprint: identityFingerprint(k1) });
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(k1);
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'trusted', fingerprint: identityFingerprint(k1) });

    await keys.trust('bob', 'Bob', identityFingerprint(k2));
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(k2);
  });

  it('says a person without a key has not set up team access, without a refusal notice', async () => {
    const { keys, refused } = keysWith({});
    await expect(keys.keyFor('bob', 'Bob', { kind: 'member' })).rejects.toThrow('Bob has not set up team access yet.');
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'none', fingerprint: null });
  });

  it('pins a member key on first use and keeps it', async () => {
    const bob = generateIdentityKeyPair().publicDer;
    const listed = { bob: [bob] };
    const { keys } = keysWith(listed);
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'new', fingerprint: identityFingerprint(bob) });
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(bob);
    listed.bob = [generateIdentityKeyPair().publicDer];
    await expect(keys.keyFor('bob', 'Bob', { kind: 'member' })).rejects.toThrow("Bob's identity key changed");
  });
});
