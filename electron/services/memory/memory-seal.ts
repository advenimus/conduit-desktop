/**
 * Writing and opening a memory's sealed text (spec M4.1). The text and every revision are sealed
 * with the vault's key; a text is sealed once when written and its sealed value is reused, so an
 * unchanged text, a read or a sync never makes a new value.
 */

import { appendRevision } from '../knowledge/kb-revisions.js';
import {
  MEMORY_HISTORY_KEY,
  MEMORY_META_KEY,
  MEMORY_TEXT_KEY,
  readMemory,
  readMemoryHistory,
  readSealedText,
  type MemoryAbout,
  type MemoryEditor,
  type MemoryMeta,
  type MemoryRevision,
} from './memory-model.js';

/** The vault key, as the memory module may use it: seal and open text, never the key itself. */
export interface MemoryCipher {
  sealText(text: string): string;
  openText(sealed: string): string;
}

export interface NewMemory {
  text: string;
  about: MemoryAbout;
  editor: MemoryEditor;
  at: string;
  /** Kept on arrival: personal memories and memories a person saves wait for no review (M4.5). */
  kept: boolean;
}

/** The config of a new memory entry: metadata, the sealed text, its first revision and the hide marker. */
export function newMemoryConfig(cipher: MemoryCipher, memory: NewMemory): Record<string, unknown> {
  const sealed = cipher.sealText(memory.text);
  const meta: MemoryMeta = {
    v: 1,
    about: memory.about,
    author: memory.editor,
    last_editor: { ...memory.editor, at: memory.at },
    ...(memory.kept ? { reviewed_at: memory.at } : {}),
  };
  const first: MemoryRevision = { at: memory.at, author: memory.editor, text: sealed };
  return { [MEMORY_META_KEY]: meta, [MEMORY_TEXT_KEY]: sealed, [MEMORY_HISTORY_KEY]: [first], embedded: {} };
}

export interface MemoryRevise {
  text: string;
  editor: MemoryEditor;
  at: string;
  reason?: string;
  kept: boolean;
}

/** The config after a new revision of the text; the same config when the text is unchanged. */
export function revisedMemoryConfig(cipher: MemoryCipher, config: Record<string, unknown>, change: MemoryRevise): Record<string, unknown> {
  const meta = readMemory(config);
  if (meta === null) throw new Error('This entry is not a memory.');
  if (openMemoryText(cipher, config) === change.text) return config;
  const sealed = cipher.sealText(change.text);
  const reviewed = change.kept ? change.at : meta.reviewed_at;
  const rev: MemoryRevision = { at: change.at, author: change.editor, ...(change.reason ? { reason: change.reason } : {}), text: sealed };
  const nextMeta: MemoryMeta = { ...meta, last_editor: { ...change.editor, at: change.at }, ...(reviewed ? { reviewed_at: reviewed } : {}) };
  return {
    ...config,
    [MEMORY_META_KEY]: nextMeta,
    [MEMORY_TEXT_KEY]: sealed,
    [MEMORY_HISTORY_KEY]: appendRevision(readMemoryHistory(config), rev, reviewed),
  };
}

/** The memory's current text, opened with the vault key. */
export function openMemoryText(cipher: MemoryCipher, config: unknown): string {
  const sealed = readSealedText(config);
  if (sealed === null) throw new Error('This memory has no text.');
  return cipher.openText(sealed);
}

/** The current text and every revision's, opened; what the orphan rule reads (KB contract 3.3). */
export function openMemoryTexts(cipher: MemoryCipher, config: unknown): string[] {
  const sealed = [readSealedText(config), ...readMemoryHistory(config).map((r) => r.text)].filter((s): s is string => s !== null);
  return [...new Set(sealed)].map((s) => cipher.openText(s));
}

/**
 * The config with its memory text and every revision opened with the old key and sealed with the
 * new one (a key change re-seals memories wherever it re-encrypts passwords); null when it is no
 * memory. A revision that holds the current text keeps sharing its sealed value.
 */
export function resealedMemoryConfig(config: Record<string, unknown>, from: MemoryCipher, to: MemoryCipher): Record<string, unknown> | null {
  if (readMemory(config) === null) return null;
  const moved = new Map<string, string>();
  const reseal = (sealed: string): string => {
    const known = moved.get(sealed);
    if (known !== undefined) return known;
    const next = to.sealText(from.openText(sealed));
    moved.set(sealed, next);
    return next;
  };
  const text = readSealedText(config);
  return {
    ...config,
    ...(text !== null ? { [MEMORY_TEXT_KEY]: reseal(text) } : {}),
    [MEMORY_HISTORY_KEY]: readMemoryHistory(config).map((rev) => ({ ...rev, text: reseal(rev.text) })),
  };
}

export const UNREADABLE_MESSAGE = 'No key of the vault opens this memory text.';

type VaultCrypto = { encrypt(data: Buffer, key: Buffer): Buffer; decrypt(data: Buffer, key: Buffer): Buffer };

/**
 * Seals with the vault's current key, the way the vault crypto seals passwords. Opens with that key,
 * then with each older key of the vault's key ring (`ring`, kept in the main process): text sealed
 * before a password change, by another device or in a restored snapshot, still opens. A text no key
 * of the ring opens is unreadable.
 */
export function cipherOfKey(key: Buffer, crypto: VaultCrypto, ring?: () => readonly Buffer[]): MemoryCipher {
  return {
    sealText: (text) => crypto.encrypt(Buffer.from(text), key).toString('base64'),
    openText: (sealed) => {
      const bytes = Buffer.from(sealed, 'base64');
      for (const candidate of ring === undefined ? [key] : [key, ...ring()]) {
        try {
          return crypto.decrypt(bytes, candidate).toString();
        } catch {
          // Not this key: try the next one of the ring.
        }
      }
      throw new Error(UNREADABLE_MESSAGE);
    },
  };
}
