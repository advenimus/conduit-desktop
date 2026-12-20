/**
 * The key ring as an open vault reads it: every epoch key the engine still reaches (the current one,
 * and older ones through their wraps), read fresh on each call so a password change, an adopted
 * change or a lock shows at once. Keys stay in the main process.
 */

import type { KeyRing } from './types.js';

export function ringKeysOf(replica: { ring(): KeyRing }): () => readonly Buffer[] {
  return () => {
    let ring: KeyRing;
    try {
      ring = replica.ring();
    } catch {
      // A closed replica reaches no key; the vault then opens with its current key alone.
      return [];
    }
    return [ring.current.kEpoch, ...[...ring.byEpoch.values()].filter((k) => k.epochId !== ring.current.epochId).map((k) => k.kEpoch)];
  };
}
