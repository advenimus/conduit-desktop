/**
 * A master password change the sync engine makes re-encrypts the vault's secret registers, never its
 * config, so memory text sealed with the old key would stop opening. The memories are opened with the
 * old key before the change and sealed again with the new key after it, as ordinary edits that sync.
 */

import { isMemoryEntry, readMemoryHistory, readSealedText } from './memory-model.js';
import { openMemoryTexts, resealedMemoryConfig, type MemoryCipher } from './memory-seal.js';

export interface KeyChangeVault extends MemoryCipher {
  listEntries(): { id: string; entry_type: string; config: Record<string, unknown> }[];
  getEntryMeta(id: string): { config: Record<string, unknown> };
  updateEntry(id: string, input: { config: Record<string, unknown> }): unknown;
}

export async function resealMemoriesAround(vault: KeyChangeVault, change: () => Promise<void>): Promise<void> {
  // Each old sealed value, opened while the old key is still the vault's.
  const opened = new Map<string, string>();
  for (const entry of vault.listEntries().filter(isMemoryEntry)) {
    const sealed = [...new Set([readSealedText(entry.config), ...readMemoryHistory(entry.config).map((r) => r.text)].filter((s): s is string => s !== null))];
    // A memory the old key cannot open stays as it is; it never stops the password change.
    try {
      const texts = openMemoryTexts(vault, entry.config);
      sealed.forEach((s, i) => opened.set(s, texts[i]));
    } catch {
      continue;
    }
  }
  await change();
  const fromOld: MemoryCipher = {
    sealText: () => {
      throw new Error('the old key seals nothing');
    },
    openText: (sealed) => {
      const text = opened.get(sealed);
      if (text === undefined) throw new Error('This memory text was not sealed with the old key.');
      return text;
    },
  };
  for (const entry of vault.listEntries().filter(isMemoryEntry)) {
    let resealed: Record<string, unknown> | null;
    try {
      resealed = resealedMemoryConfig(entry.config, fromOld, vault);
    } catch {
      console.warn('[memory] a memory could not be sealed with the new key');
      continue;
    }
    if (resealed !== null) vault.updateEntry(entry.id, { config: resealed });
  }
}
