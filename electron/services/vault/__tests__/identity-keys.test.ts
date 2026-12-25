// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { identityFingerprint } from '../identity-codes.js';
import { createIdentityKeys, IdentityKeyRefusedError, newestFirst } from '../identity-keys.js';
import type { IdentityPin, IdentityPinStore } from '../identity-pin-store.js';
import { generateIdentityKeyPair } from '../team-crypto.js';

function memoryPins(saved: Record<string, IdentityPin> = {}): IdentityPinStore {
  const pins = new Map(Object.entries(saved).map(([userId, pin]) => [`me/${userId}`, pin]));
  return {
    get: async (account, userId) => pins.get(`${account}/${userId}`) ?? null,
    set: async (account, userId, pin) => void pins.set(`${account}/${userId}`, pin),
  };
}

const own = generateIdentityKeyPair().publicDer;
const b64 = (der: Buffer) => der.toString('base64');
const person = (name: string, email = `${name.toLowerCase()}@acme.test`) => ({ name, email });
const ANN = { userId: 'ann', ...person('Ann') };
const BOB = { userId: 'bob', ...person('Bob') };
const CY = { userId: 'cy', ...person('Cy') };
const ME = { userId: 'me', ...person('You') };
const shown = (who: typeof BOB, key: Buffer) => ({ ...who, fingerprint: identityFingerprint(key) });

function keysWith(listed: Record<string, Buffer[]>, saved?: Record<string, IdentityPin>) {
  const refused = vi.fn();
  const keys = createIdentityKeys({
    pins: memoryPins(saved),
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
    expect(await keys.keyFor(shown(ME, own))).toEqual(own);
    expect(await keys.memberKeys([ME], [shown(ME, own)])).toEqual(new Map([['me', own]]));
    expect(await keys.status(ME)).toEqual({ userId: 'me', state: 'trusted', fingerprint: identityFingerprint(own), compared: null });
  });

  it('uses the newest key when a person lists more than one and none is trusted, shows its safety number, and pins it once compared', async () => {
    const [k1, k2] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys, refused } = keysWith({ bob: [k1, k2] });
    expect(await keys.status(BOB)).toEqual({ userId: 'bob', state: 'new', fingerprint: identityFingerprint(k2), compared: null });
    expect(await keys.keyFor(shown(BOB, k2))).toEqual(k2);
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status(BOB)).toEqual({ userId: 'bob', state: 'trusted', fingerprint: identityFingerprint(k2), compared: person('Bob') });

    await keys.trust(shown(BOB, k1));
    expect(await keys.memberKeys([BOB], [shown(BOB, k1)])).toEqual(new Map([['bob', k1]]));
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
    for (const missing of [keys.keyFor(shown(BOB, own)), keys.memberKeys([BOB], [shown(BOB, own)])]) {
      await expect(missing).rejects.toThrow('Bob has not set up team access yet.');
      await expect(missing).rejects.not.toBeInstanceOf(IdentityKeyRefusedError);
    }
    expect(refused).not.toHaveBeenCalled();
    expect(await keys.status(BOB)).toEqual({ userId: 'bob', state: 'none', fingerprint: null, compared: null });
  });

  it('names every member whose key was not compared yet, and pins none of them', async () => {
    const [ann, bob, cy] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys, refused } = keysWith({ ann: [ann], bob: [bob], cy: [cy] });
    const members = [ME, ANN, BOB, CY];
    const listed = [shown(ME, own), shown(ANN, ann), shown(BOB, bob), shown(CY, cy)];
    await keys.trust(shown(BOB, bob));

    const first = keys.memberKeys(members, listed);
    await expect(first).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await expect(first).rejects.toThrow("Compare safety numbers with Ann and Cy first, then trust their keys in the vault's Members.");
    expect(refused).toHaveBeenCalledTimes(1);
    expect(await keys.status(ANN)).toMatchObject({ state: 'new' });

    await keys.trust(shown(ANN, ann));
    await keys.trust(shown(CY, cy));
    expect(await keys.memberKeys(members, listed)).toEqual(new Map([['me', own], ['ann', ann], ['bob', bob], ['cy', cy]]));
  });

  it('refuses a trusted member whose key changed', async () => {
    const bob = generateIdentityKeyPair().publicDer;
    const listed = { bob: [bob] };
    const { keys, refused } = keysWith(listed);
    await keys.trust(shown(BOB, bob));
    listed.bob = [generateIdentityKeyPair().publicDer];
    const changed = keys.memberKeys([BOB], [shown(BOB, bob)]);
    await expect(changed).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await expect(changed).rejects.toThrow("Bob's identity key changed");
    expect(refused).toHaveBeenCalledWith(expect.stringContaining("Bob's identity key changed"));
  });

  it('keeps the name and the email a key was compared under, and asks again when either is another one now', async () => {
    const bob = generateIdentityKeyPair().publicDer;
    const { keys, refused } = keysWith({ bob: [bob] });
    await keys.trust(shown(BOB, bob));
    for (const now of [{ ...BOB, name: 'Rob' }, { ...BOB, email: 'rob@acme.test' }]) {
      expect(await keys.status(now)).toEqual({ userId: 'bob', state: 'renamed', fingerprint: identityFingerprint(bob), compared: person('Bob') });
      await expect(keys.keyFor(shown(now, bob))).rejects.toThrow('compared as Bob, bob@acme.test');
      await expect(keys.memberKeys([now], [shown(now, bob)])).rejects.toThrow('compared as Bob, bob@acme.test');
      await expect(keys.memberKeys([now], [shown(BOB, bob)])).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    }
    expect(refused).toHaveBeenCalledTimes(6);
    expect(await keys.status(BOB)).toMatchObject({ state: 'trusted' });

    const rob = { ...BOB, name: 'Rob' };
    await keys.trust(shown(rob, bob));
    expect(await keys.status(rob)).toMatchObject({ state: 'trusted', compared: person('Rob', 'bob@acme.test') });
    expect(await keys.keyFor(shown(rob, bob))).toEqual(bob);
  });

  it('asks once for a trusted key that was saved without a name', async () => {
    const bob = generateIdentityKeyPair().publicDer;
    const { keys } = keysWith({ bob: [bob] }, { bob: { key: b64(bob), person: null } });
    expect(await keys.status(BOB)).toEqual({ userId: 'bob', state: 'renamed', fingerprint: identityFingerprint(bob), compared: null });
    await expect(keys.keyFor(shown(BOB, bob))).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await expect(keys.memberKeys([BOB], [shown(BOB, bob)])).rejects.toThrow('Compare safety numbers with Bob first, then trust the key');
    await keys.trust(shown(BOB, bob));
    expect(await keys.status(BOB)).toMatchObject({ state: 'trusted' });
    expect(await keys.memberKeys([BOB], [shown(BOB, bob)])).toEqual(new Map([['bob', bob]]));
  });

  it('shows who a key was compared with beside a key that changed', async () => {
    const [before, now] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys } = keysWith({ bob: [now] }, { bob: { key: b64(before), person: person('Bob') } });
    expect(await keys.status({ ...BOB, name: 'Rob' })).toEqual({ userId: 'bob', state: 'changed', fingerprint: identityFingerprint(now), compared: person('Bob') });
  });

  it('gives the members keys only when the user was shown exactly the people and numbers it has saved', async () => {
    const [bob, other] = [generateIdentityKeyPair().publicDer, generateIdentityKeyPair().publicDer];
    const { keys } = keysWith({ bob: [bob, other] });
    await keys.trust(shown(BOB, bob));
    const mine = shown(ME, own);
    for (const list of [[], [mine], [mine, mine], [mine, shown(ANN, bob)], [mine, shown(BOB, bob), shown(ANN, bob)], [mine, shown(BOB, other)], [mine, shown({ ...BOB, name: 'Rob' }, bob)]]) {
      await expect(keys.memberKeys([ME, BOB], list)).rejects.toThrow('The members of this vault changed. Check the names again.');
    }
    expect(await keys.memberKeys([ME, BOB], [shown(BOB, bob), mine])).toEqual(new Map([['me', own], ['bob', bob]]));
  });
});
