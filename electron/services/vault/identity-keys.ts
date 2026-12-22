/**
 * Which identity public key a team vault key may be wrapped to. The server only stores keys; this
 * computer decides. Your own key comes from your own identity key. Someone else's key is pinned when
 * you compare their safety number, by adding them to a vault or by trusting the key, and a wrap to any
 * other key for them is refused, naming them. The name and the email on screen are pinned with the key:
 * when the server lists the person under others, the key is used again only after a new comparison.
 * Adding someone to a vault needs the safety number the person adding them saw, so the key wrapped to
 * is the key that was shown.
 */

import { identityFingerprint, sameCode } from './identity-codes.js';
import type { IdentityPinStore, Person } from './identity-pin-store.js';

/** `renamed`: the trusted key, but it was compared under another name or email, or saved without one. */
export type IdentityKeyState = 'trusted' | 'renamed' | 'new' | 'changed' | 'none';

export interface IdentityKeyStatus {
  readonly userId: string;
  readonly state: IdentityKeyState;
  /** The safety number of the key a wrap would use; null when there is none. */
  readonly fingerprint: string | null;
  /** Who the user compared the trusted key with, as saved then. */
  readonly compared: Person | null;
}

/** One active identity public key the server lists for a person. */
export interface ListedIdentityKey {
  readonly id: string;
  /** Base64 DER. */
  readonly publicKey: string;
  readonly createdAt: string | null;
}

/** A person as the server lists them now. */
export interface ListedPerson extends Person {
  readonly userId: string;
}

/** A person and the safety number the user was shown for them, and said yes to. */
export interface ShownKey extends ListedPerson {
  readonly fingerprint: string;
}

export class IdentityKeyRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityKeyRefusedError';
  }
}

export interface IdentityKeysDeps {
  readonly pins: IdentityPinStore;
  account(): string;
  ownPublic(): Promise<Buffer>;
  /** The active identity public keys the server lists for a person, in any order. */
  activeKeys(userId: string): Promise<ListedIdentityKey[]>;
  /** Told each refusal, for a notice. */
  refused?(message: string): void;
}

export interface IdentityKeys {
  /** The key to add a person with: their pinned key, else the one whose safety number was shown. */
  keyFor(shown: ShownKey): Promise<Buffer>;
  /**
   * The keys of everyone in a vault, by user id. Refused, naming them, while some were not compared as
   * they are listed now, and when `shown` is not exactly what is pinned for these members.
   */
  memberKeys(members: readonly ListedPerson[], shown: readonly ShownKey[]): Promise<Map<string, Buffer>>;
  status(person: ListedPerson): Promise<IdentityKeyStatus>;
  /** Trusts the person's current key whose safety number was shown (and compared with them). */
  trust(shown: ShownKey): Promise<void>;
}

const fpOf = (b64: string) => identityFingerprint(Buffer.from(b64, 'base64'));

const samePerson = (a: Person | null, b: Person) => a !== null && a.name === b.name && a.email === b.email;
const nameOf = ({ name, email }: Person) => name || email || 'A teammate';
const fullNameOf = (p: Person) => (p.email && p.email !== p.name ? `${nameOf(p)}, ${p.email}` : nameOf(p));

const timeOf = (k: ListedIdentityKey) => {
  const t = k.createdAt ? Date.parse(k.createdAt) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
};

/** Newest first by creation time, ties by id, so a person with several keys always offers the same one. */
export function newestFirst(listed: readonly ListedIdentityKey[]): string[] {
  const sorted = [...listed].sort((a, b) => timeOf(b) - timeOf(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return [...new Set(sorted.map((k) => k.publicKey))];
}

export function createIdentityKeys(deps: IdentityKeysDeps): IdentityKeys {
  const refuse = (message: string): never => {
    deps.refused?.(message);
    throw new IdentityKeyRefusedError(message);
  };

  const ownKey = async (): Promise<string> => {
    const own = (await deps.ownPublic()).toString('base64');
    const account = deps.account();
    if ((await deps.pins.get(account, account))?.key !== own) await deps.pins.set(account, account, { key: own, person: null });
    return own;
  };

  const look = async (userId: string) => {
    const keys = newestFirst(await deps.activeKeys(userId));
    const pin = await deps.pins.get(deps.account(), userId);
    return { keys, pin };
  };

  /** The person's pin while they still list its key, or null when none was ever pinned. */
  const currentPin = (person: Person, { keys, pin }: Awaited<ReturnType<typeof look>>) => {
    const who = nameOf(person);
    if (keys.length === 0) throw new Error(`${who} has not set up team access yet.`);
    if (pin === null || keys.includes(pin.key)) return pin;
    return refuse(`${who}'s identity key changed. Compare safety numbers with ${who}, then trust the new key in the vault's Members.`);
  };

  const refuseNotCompared = (names: readonly string[]): never =>
    refuse(`Compare safety numbers with ${new Intl.ListFormat('en').format(names)} first, then trust ${names.length === 1 ? 'the key' : 'their keys'} in the vault's Members.`);

  const withSavedName = (person: Person, saved: Person | null) =>
    saved === null ? nameOf(person) : `${nameOf(person)} (compared as ${fullNameOf(saved)})`;

  return {
    async keyFor(shown) {
      const { userId, name, email, fingerprint } = shown;
      if (userId === deps.account()) return Buffer.from(await ownKey(), 'base64');
      const seen = await look(userId);
      const pin = currentPin(shown, seen);
      if (pin !== null) {
        if (!samePerson(pin.person, shown)) refuseNotCompared([withSavedName(shown, pin.person)]);
        if (!sameCode(fingerprint, fpOf(pin.key))) refuse(`${nameOf(shown)}'s safety number changed while you were adding them. Check it again.`);
        return Buffer.from(pin.key, 'base64');
      }
      // A person listing several keys gets the newest, and it is the safety number shown for them.
      const [newest] = seen.keys;
      if (!sameCode(fingerprint, fpOf(newest))) refuse(`Compare ${nameOf(shown)}'s safety number before adding them.`);
      await deps.pins.set(deps.account(), userId, { key: newest, person: { name, email } });
      return Buffer.from(newest, 'base64');
    },

    async memberKeys(members, shown) {
      const shownById = new Map(shown.map((s) => [s.userId, s]));
      const changed = () => new Error('The members of this vault changed. Check the names again.');
      if (shown.length !== members.length || !members.every((m) => shownById.has(m.userId))) throw changed();
      const keys = new Map<string, Buffer>();
      const notCompared: string[] = [];
      let asShown = true;
      for (const member of members) {
        const { userId } = member;
        if (userId === deps.account()) {
          keys.set(userId, Buffer.from(await ownKey(), 'base64'));
          continue;
        }
        const pin = currentPin(member, await look(userId));
        if (pin === null || !samePerson(pin.person, member)) {
          notCompared.push(withSavedName(member, pin?.person ?? null));
          continue;
        }
        const seen = shownById.get(userId)!;
        if (!samePerson(pin.person, seen) || !sameCode(seen.fingerprint, fpOf(pin.key))) asShown = false;
        keys.set(userId, Buffer.from(pin.key, 'base64'));
      }
      if (notCompared.length > 0) refuseNotCompared(notCompared);
      if (!asShown) throw changed();
      return keys;
    },

    async status(person) {
      const { userId } = person;
      if (userId === deps.account()) return { userId, state: 'trusted', fingerprint: fpOf(await ownKey()), compared: null };
      const { keys, pin } = await look(userId);
      if (keys.length === 0) return { userId, state: 'none', fingerprint: null, compared: null };
      if (pin === null) return { userId, state: 'new', fingerprint: fpOf(keys[0]), compared: null };
      if (!keys.includes(pin.key)) return { userId, state: 'changed', fingerprint: fpOf(keys[0]), compared: pin.person };
      return { userId, state: samePerson(pin.person, person) ? 'trusted' : 'renamed', fingerprint: fpOf(pin.key), compared: pin.person };
    },

    async trust({ userId, name, email, fingerprint }) {
      if (userId === deps.account()) return;
      const { keys } = await look(userId);
      const match = keys.filter((k) => sameCode(fingerprint, fpOf(k)));
      if (match.length !== 1) refuse(`${nameOf({ name, email })}'s safety number is no longer ${fingerprint}. Check it again.`);
      await deps.pins.set(deps.account(), userId, { key: match[0], person: { name, email } });
    },
  };
}
