/**
 * The key and status of a local store kept under a random key sealed by the OS secure store
 * (sealed-lines.ts). Saved data that no key opens can never be read again, so it is never written
 * over: the store says `unreadable` and keeps changes in memory until the user starts over. When the
 * OS secure store cannot be used, or gave no key at this start, the store says `not_saved` and
 * touches nothing on disk.
 */

import fs from 'node:fs';
import { secureStoreAvailable, type SecureStore } from './secure-store.js';
import { createLocalKey, openLocalKey } from './sealed-lines.js';

/** saved: on disk, encrypted. not_saved: the OS secret store is not usable in this run. unreadable: what is saved cannot be opened. */
export type SealedStoreStatus = 'saved' | 'not_saved' | 'unreadable';

export interface SealedStoreDeps {
  readonly secureStore: SecureStore;
  /** False when the OS secret store is missing or weak (a Linux desktop with no keyring). */
  storeUsable(): Promise<boolean>;
  dir(): string;
}

export interface SealedStoreKeyOptions {
  readonly secureStore: SecureStore;
  storeUsable(): Promise<boolean>;
  keyFile(): string;
  /** Whether anything is saved that the key would open. */
  hasSaved(): boolean;
  /** Whether what is saved opens under the key; a store whose saved data must open whole says so here. */
  opens?(key: Buffer): boolean;
  /** Run once when the store first opens as saved; a throw makes the store `not_saved`. */
  afterOpen?(): void;
  readonly warnings: {
    /** When the saved key cannot be opened. */
    readonly keyNotOpened: string;
    /** When the store cannot be opened at all. */
    readonly notOpened: string;
    /** When a new key cannot be made, so nothing can be saved this run. */
    readonly keyNotMade: string;
  };
}

export interface SealedStoreKey {
  /** Opens the key on first call; the same status after, until a write fails or the user starts over. */
  status(): Promise<SealedStoreStatus>;
  /** The open key; null while none is open. */
  current(): Buffer | null;
  /**
   * The key to write with, made and saved on first write. Only while `saved`. Null when a new key
   * cannot be made: the store is then `not_saved` and keeps everything in memory until the app quits.
   * A write that fails with a key in hand changes nothing here; the store keeps what it could not write.
   */
  forWrite(): Promise<Buffer | null>;
  /**
   * Only while `unreadable`: removes the saved data with `removeSaved`, then the key, and opens as
   * `saved` again; the next write makes a new key. False when the status was not `unreadable`.
   */
  startOver(removeSaved: () => void): Promise<boolean>;
}

const errName = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

/**
 * The lines of a sealed-lines file that were written whole. Every write ends its line, so a last
 * line with no end was cut short by a quit mid-write and is not counted.
 */
export function wholeLines(text: string): string[] {
  const lines = text.split('\n');
  lines.pop();
  return lines.filter((line) => line !== '');
}

/**
 * The rule for a store kept as sealed lines, for its `opens`: a key opens the store when it holds no
 * whole line, or at least one of them opens. A key that opens none of them is not the store's key:
 * the store is unreadable, never cleaned of records it cannot open. A store's cleanup keeps every
 * line that does not open, and counts it as unreadable.
 */
export function someLineOpens<T>(lines: Iterable<T>, opens: (line: T) => boolean): boolean {
  let any = false;
  for (const line of lines) {
    if (opens(line)) return true;
    any = true;
  }
  return !any;
}

export function sealedStoreKey(options: SealedStoreKeyOptions): SealedStoreKey {
  let state: SealedStoreStatus | null = null;
  let key: Buffer | null = null;

  const openKey = async (): Promise<SealedStoreStatus> => {
    if (!fs.existsSync(options.keyFile())) return options.hasSaved() ? 'unreadable' : 'saved';
    key = await openLocalKey(options.secureStore, options.keyFile(), options.warnings.keyNotOpened);
    if (key && options.hasSaved() && options.opens && !options.opens(key)) key = null;
    return key ? 'saved' : 'unreadable';
  };

  const status = async (): Promise<SealedStoreStatus> => {
    if (state !== null) return state;
    try {
      state = (await options.storeUsable()) && (await secureStoreAvailable(options.secureStore)) ? await openKey() : 'not_saved';
      if (state === 'saved') options.afterOpen?.();
    } catch (err) {
      console.warn(options.warnings.notOpened, { name: errName(err) });
      key = null;
      state = 'not_saved';
    }
    return state;
  };

  return {
    status,
    current: () => key,
    forWrite: async () => {
      if (state !== 'saved') throw new Error(`The store is ${state ?? 'not open'}; nothing is written.`);
      if (key) return key;
      try {
        key = await createLocalKey(options.secureStore, options.keyFile());
        return key;
      } catch (err) {
        console.warn(options.warnings.keyNotMade, { name: errName(err) });
        state = 'not_saved';
        return null;
      }
    },
    startOver: async (removeSaved) => {
      if ((await status()) !== 'unreadable') return false;
      removeSaved();
      fs.rmSync(options.keyFile(), { force: true });
      key = null;
      state = 'saved';
      return true;
    },
  };
}
