/**
 * Which identity public key a team vault key may be wrapped to. The server only stores keys; this
 * computer decides. Your own key comes from your own identity key. Someone else's key is pinned the
 * first time it is used (or when you compare their safety number and trust it), and a wrap to any
 * other key for them is refused, naming them. Adding someone to a vault needs the safety number the
 * person adding them saw, so the key wrapped to is the key that was shown.
 */

import { identityFingerprint, sameCode } from './identity-codes.js';
import type { IdentityPinStore } from './identity-pin-store.js';

export type IdentityKeyState = 'trusted' | 'new' | 'changed' | 'several' | 'none';

export interface IdentityKeyStatus {
  readonly userId: string;
  readonly state: IdentityKeyState;
  /** The safety number of the key a wrap would use, or of the one new key; null when there is none or several. */
  readonly fingerprint: string | null;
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
  /** The active identity public keys (base64 DER) the server lists for a person. */
  activeKeys(userId: string): Promise<string[]>;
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
    const keys = [...new Set(await deps.activeKeys(userId))];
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
      if (keys.length > 1) refuse(`${who} has more than one identity key, so Conduit can't tell which one is theirs. Ask ${who} to set up team access again.`);
      if (firstUse.kind === 'shown' && (firstUse.fingerprint === undefined || !sameCode(firstUse.fingerprint, fpOf(keys[0])))) {
        refuse(`Compare ${who}'s safety number before adding them.`);
      }
      await deps.pins.set(deps.account(), userId, keys[0]);
      return Buffer.from(keys[0], 'base64');
    },

    async status(userId) {
      if (userId === deps.account()) return { userId, state: 'trusted', fingerprint: fpOf(await ownKey()) };
      const { keys, pinned } = await look(userId);
      const single = keys.length === 1 ? fpOf(keys[0]) : null;
      if (pinned !== null && keys.includes(pinned)) return { userId, state: 'trusted', fingerprint: fpOf(pinned) };
      if (keys.length === 0) return { userId, state: 'none', fingerprint: null };
      if (pinned !== null) return { userId, state: 'changed', fingerprint: single };
      return { userId, state: keys.length > 1 ? 'several' : 'new', fingerprint: single };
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
