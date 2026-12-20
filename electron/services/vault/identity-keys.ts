/**
 * Which identity public key a team vault key may be wrapped to. The server only stores keys; this
 * computer decides. Your own key comes from your own identity key. Someone else's key is pinned the
 * first time it is used (or when you compare their safety number and trust it), and a wrap to any
 * other key for them is refused, naming them. Adding someone to a vault needs the safety number the
 * person adding them saw, so the key wrapped to is the key that was shown.
 */

import { identityFingerprint, sameCode } from './identity-codes.js';
import type { IdentityPinStore } from './identity-pin-store.js';

export type IdentityKeyState = 'trusted' | 'new' | 'changed' | 'none';

export interface IdentityKeyStatus {
  readonly userId: string;
  readonly state: IdentityKeyState;
  /** The safety number of the key a wrap would use; null when there is none. */
  readonly fingerprint: string | null;
}

/** One active identity public key the server lists for a person. */
export interface ListedIdentityKey {
  readonly id: string;
  /** Base64 DER. */
  readonly publicKey: string;
  readonly createdAt: string | null;
}

/** First use of a key: allowed for someone already in the vault, or only for the safety number that was shown. */
export type FirstUse = { readonly kind: 'member' } | { readonly kind: 'shown'; readonly fingerprint: string | undefined };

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
  keyFor(userId: string, who: string, firstUse: FirstUse): Promise<Buffer>;
  status(userId: string): Promise<IdentityKeyStatus>;
  /** Trusts the person's current key whose safety number is `fingerprint` (compared with them). */
  trust(userId: string, who: string, fingerprint: string): Promise<void>;
}

const fpOf = (b64: string) => identityFingerprint(Buffer.from(b64, 'base64'));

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
    if ((await deps.pins.get(account, account)) !== own) await deps.pins.set(account, account, own);
    return own;
  };

  const look = async (userId: string) => {
    const keys = newestFirst(await deps.activeKeys(userId));
    const pinned = await deps.pins.get(deps.account(), userId);
    return { keys, pinned };
  };

  return {
    async keyFor(userId, who, firstUse) {
      if (userId === deps.account()) return Buffer.from(await ownKey(), 'base64');
      const { keys, pinned } = await look(userId);
      if (pinned !== null) {
        if (keys.includes(pinned)) {
          if (firstUse.kind === 'shown' && firstUse.fingerprint !== undefined && !sameCode(firstUse.fingerprint, fpOf(pinned))) {
            refuse(`${who}'s safety number changed while you were adding them. Check it again.`);
          }
          return Buffer.from(pinned, 'base64');
        }
        if (keys.length === 0) throw new Error(`${who} has not set up team access yet.`);
        refuse(`${who}'s identity key changed. Compare safety numbers with ${who}, then trust the new key in the vault's Members.`);
      }
      if (keys.length === 0) throw new Error(`${who} has not set up team access yet.`);
      // A person listing several keys gets the newest, and it is the safety number shown for them.
      if (firstUse.kind === 'shown' && (firstUse.fingerprint === undefined || !sameCode(firstUse.fingerprint, fpOf(keys[0])))) {
        refuse(`Compare ${who}'s safety number before adding them.`);
      }
      await deps.pins.set(deps.account(), userId, keys[0]);
      return Buffer.from(keys[0], 'base64');
    },

    async status(userId) {
      if (userId === deps.account()) return { userId, state: 'trusted', fingerprint: fpOf(await ownKey()) };
      const { keys, pinned } = await look(userId);
      const first = keys.length > 0 ? fpOf(keys[0]) : null;
      if (pinned !== null && keys.includes(pinned)) return { userId, state: 'trusted', fingerprint: fpOf(pinned) };
      if (keys.length === 0) return { userId, state: 'none', fingerprint: null };
      if (pinned !== null) return { userId, state: 'changed', fingerprint: first };
      return { userId, state: 'new', fingerprint: first };
    },

    async trust(userId, who, fingerprint) {
      if (userId === deps.account()) return;
      const { keys } = await look(userId);
      const match = keys.filter((k) => sameCode(fingerprint, fpOf(k)));
      if (match.length !== 1) refuse(`${who}'s safety number is no longer ${fingerprint}. Check it again.`);
      await deps.pins.set(deps.account(), userId, match[0]);
    },
  };
}
