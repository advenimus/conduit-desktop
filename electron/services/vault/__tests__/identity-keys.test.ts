// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { identityFingerprint } from '../identity-codes.js';
import { createIdentityKeys, IdentityKeyRefusedError, newestFirst } from '../identity-keys.js';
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
    // Listed oldest first: each key is a day newer than the one before it.
    activeKeys: async (userId) => (listed[userId] ?? []).map((k, i) => ({
      id: `${userId}-${i}`, publicKey: b64(k), createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    })),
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

  it('uses the newest key when a person lists more than one and none is trusted, shows its safety number, and pins it', async () => {
    const [k1, k2] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys, refused } = keysWith({ bob: [k1, k2] });
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'new', fingerprint: identityFingerprint(k2) });
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(k2);
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'trusted', fingerprint: identityFingerprint(k2) });

    await keys.trust('bob', 'Bob', identityFingerprint(k1));
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(k1);
  });

  it('picks the same key whatever order the server lists them in', async () => {
    const [k1, k2, k3] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const at = '2026-03-01T00:00:00.000Z';
    const rows = [
      { id: 'a', publicKey: b64(k1), createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', publicKey: b64(k2), createdAt: at },
      { id: 'c', publicKey: b64(k3), createdAt: at },
    ];
    for (const listed of [rows, [...rows].reverse(), [rows[2], rows[0], rows[1]]]) {
      expect(newestFirst(listed)[0]).toBe(b64(k3));
    }
    expect(newestFirst([{ id: 'z', publicKey: b64(k1), createdAt: null }, { id: 'a', publicKey: b64(k2), createdAt: at }])[0]).toBe(b64(k2));
  });

  it('says a person without a key has not set up team access, without a refusal notice', async () => {
    const { keys, refused } = keysWith({});
    const missing = keys.keyFor('bob', 'Bob', { kind: 'member' });
    await expect(missing).rejects.toThrow('Bob has not set up team access yet.');
    await expect(missing).rejects.not.toBeInstanceOf(IdentityKeyRefusedError);
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'none', fingerprint: null });
  });

  it('pins a member key on first use and keeps it', async () => {
    const bob = generateIdentityKeyPair().publicDer;
    const listed = { bob: [bob] };
    const { keys, refused } = keysWith(listed);
    expect(await keys.status('bob')).toEqual({ userId: 'bob', state: 'new', fingerprint: identityFingerprint(bob) });
    expect(await keys.keyFor('bob', 'Bob', { kind: 'member' })).toEqual(bob);
    listed.bob = [generateIdentityKeyPair().publicDer];
    const changed = keys.keyFor('bob', 'Bob', { kind: 'member' });
    await expect(changed).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await expect(changed).rejects.toThrow("Bob's identity key changed");
    expect(refused).toHaveBeenCalledWith(expect.stringContaining("Bob's identity key changed"));
  });
});
