/**
 * Team memories waiting for review (spec M4.5): the knowledge base's unseen agent edit rule on
 * memory records. Pure rules plus the opening of the last kept text; no vault writes here.
 */

import { baselineRevision } from '../knowledge/kb-revisions.js';
import { readMemoryHistory, type MemoryEditor, type MemoryMeta } from './memory-model.js';
import type { MemoryVaultRef } from './memory-reach.js';

/** A team memory an agent wrote or changed that no person kept since. Personal memories never wait. */
export function waitsForReview(kind: 'personal' | 'team', meta: MemoryMeta): boolean {
  return kind === 'team' && (meta.reviewed_at === undefined || meta.reviewed_at < meta.last_editor.at);
}

/** The text chats load for a memory that waits: its newest revision a person kept, opened. */
export interface KeptText {
  text: string;
  author: MemoryEditor;
  at: string;
}

/** The last kept text of a memory that waits for review; null when it never had one (a new memory) or it cannot be opened. */
export function keptTextOf(ref: Pick<MemoryVaultRef, 'vault'>, config: unknown, meta: MemoryMeta): KeptText | null {
  const kept = baselineRevision(readMemoryHistory(config), meta.reviewed_at);
  if (kept === null) return null;
  try {
    return { text: ref.vault.openText(kept.text), author: kept.author, at: kept.at };
  } catch {
    return null;
  }
}
