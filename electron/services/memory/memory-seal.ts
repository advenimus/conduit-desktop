/**
 * Writing and opening a memory's sealed text (spec M4.1). The text and every revision are sealed
 * with a key derived from the vault's key and bound to the memory's entry id; a text is sealed once
 * when written and its sealed value is reused, so an unchanged text, a read or a sync never makes a
 * new value.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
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

/** The vault key, as the memory module may use it: seal and open a memory's text, never the key itself. */
export interface MemoryCipher {
  sealText(text: string, entryId: string): string;
  openText(sealed: string, entryId: string): string;
}

/** A memory entry as the seal reads it: its id is part of every sealed text. */
export interface MemoryEntryRef {
  id: string;
  config: unknown;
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
export function newMemoryConfig(cipher: MemoryCipher, entryId: string, memory: NewMemory): Record<string, unknown> {
  const sealed = cipher.sealText(memory.text, entryId);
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
export function revisedMemoryConfig(cipher: MemoryCipher, entry: MemoryEntryRef & { config: Record<string, unknown> }, change: MemoryRevise): Record<string, unknown> {
  const { config } = entry;
  const meta = readMemory(config);
  if (meta === null) throw new Error('This entry is not a memory.');
  if (openMemoryText(cipher, entry) === change.text) return config;
  const sealed = cipher.sealText(change.text, entry.id);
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
export function openMemoryText(cipher: MemoryCipher, entry: MemoryEntryRef): string {
  const sealed = readSealedText(entry.config);
  if (sealed === null) throw new Error('This memory has no text.');
  return cipher.openText(sealed, entry.id);
}

/** The current text and every revision's, opened; what the orphan rule reads (KB contract 3.3). */
export function openMemoryTexts(cipher: MemoryCipher, entry: MemoryEntryRef): string[] {
  const sealed = [readSealedText(entry.config), ...readMemoryHistory(entry.config).map((r) => r.text)].filter((s): s is string => s !== null);
  return [...new Set(sealed)].map((s) => cipher.openText(s, entry.id));
}

/**
 * The config with its memory text and every revision opened with the old key and sealed with the
 * new one (a key change re-seals memories wherever it re-encrypts passwords); null when it is no
 * memory. A revision that holds the current text keeps sharing its sealed value. Throws when the old
 * key does not open one of them.
 */
export function resealedMemoryConfig(entry: MemoryEntryRef & { config: Record<string, unknown> }, from: MemoryCipher, to: MemoryCipher): Record<string, unknown> | null {
  const { id, config } = entry;
  if (readMemory(config) === null) return null;
  const moved = new Map<string, string>();
  const reseal = (sealed: string): string => {
    const known = moved.get(sealed);
    if (known !== undefined) return known;
    const next = to.sealText(from.openText(sealed, id), id);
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

/**
 * As resealedMemoryConfig, and null for a memory the old key does not open: a key change leaves that
 * memory as it is (unreadable, never deleted) and goes on with the rest.
 */
export function resealedIfOpens(entry: MemoryEntryRef & { config: Record<string, unknown> }, from: MemoryCipher, to: MemoryCipher): Record<string, unknown> | null {
  try {
    return resealedMemoryConfig(entry, from, to);
  } catch {
    return null;
  }
}

export const UNREADABLE_MESSAGE = 'No key of the vault opens this memory text.';

/** The HKDF info that derives the memory text key from a vault key, and the label in each text's associated data. */
export const MEMORY_SEAL_LABEL = 'conduit-memory-text-v1';
/** Every sealed memory text starts with it; base64 never holds a colon, so no other vault value reads as one. */
export const MEMORY_SEAL_PREFIX = 'm1:';

const NONCE_LEN = 12;
const TAG_LEN = 16;

/** The key memory text is sealed with: never the vault key itself, so no other value of the vault opens as memory. */
export function memoryTextKey(vaultKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', vaultKey, Buffer.alloc(0), MEMORY_SEAL_LABEL, 32));
}

/** Binds a sealed text to the memory it belongs to: text copied into another entry does not open. */
export function memoryTextAad(entryId: string): Buffer {
  return Buffer.from(`${MEMORY_SEAL_LABEL}:${entryId}`, 'utf-8');
}

export function sealMemoryText(vaultKey: Buffer, entryId: string, text: string, nonce: Buffer = randomBytes(NONCE_LEN)): string {
  const cipher = createCipheriv('aes-256-gcm', memoryTextKey(vaultKey), nonce);
  cipher.setAAD(memoryTextAad(entryId));
  const body = Buffer.concat([cipher.update(text, 'utf-8'), cipher.final()]);
  return MEMORY_SEAL_PREFIX + Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64');
}

/** The text, or null when this key does not open it for this memory. */
function openWith(vaultKey: Buffer, entryId: string, bytes: Buffer): string | null {
  try {
    const decipher = createDecipheriv('aes-256-gcm', memoryTextKey(vaultKey), bytes.subarray(0, NONCE_LEN));
    decipher.setAAD(memoryTextAad(entryId));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_LEN));
    return Buffer.concat([decipher.update(bytes.subarray(NONCE_LEN, bytes.length - TAG_LEN)), decipher.final()]).toString('utf-8');
  } catch {
    return null;
  }
}

/**
 * Seals with the vault's current key. Opens with that key, then with each older key of the vault's
 * key ring (`ring`, kept in the main process): text sealed before a password change, by another
 * device or in a restored snapshot, still opens. A text no key of the ring opens for this memory is
 * unreadable.
 */
export function cipherOfKey(key: Buffer, ring?: () => readonly Buffer[]): MemoryCipher {
  return {
    sealText: (text, entryId) => sealMemoryText(key, entryId, text),
    openText: (sealed, entryId) => {
      const bytes = sealed.startsWith(MEMORY_SEAL_PREFIX) ? Buffer.from(sealed.slice(MEMORY_SEAL_PREFIX.length), 'base64') : null;
      if (bytes === null || bytes.length < NONCE_LEN + TAG_LEN) throw new Error(UNREADABLE_MESSAGE);
      for (const candidate of ring === undefined ? [key] : [key, ...ring()]) {
        const text = openWith(candidate, entryId, bytes);
        if (text !== null) return text;
      }
      throw new Error(UNREADABLE_MESSAGE);
    },
  };
}
