/**
 * A master password change the sync engine makes re-encrypts the vault's secret registers, never its
 * config, so memory text sealed with the old key would stop opening. The memories are opened with the
 * old key before the change and sealed again with the new key after it, as ordinary edits that sync.
 */

import { resealedMemoryConfig, type MemoryCipher } from './memory-seal.js';

export interface KeyChangeVault extends MemoryCipher {
  listEntries(): { id: string; config: Record<string, unknown> }[];
  updateEntry(id: string, input: { config: Record<string, unknown> }): unknown;
}

/** Text as it is: what a memory's config holds between the old key and the new. */
const PLAIN: MemoryCipher = { sealText: (text) => text, openText: (text) => text };

export async function resealMemoriesAround(vault: KeyChangeVault, change: () => Promise<void>): Promise<void> {
  const opened = new Map<string, Record<string, unknown>>();
  for (const entry of vault.listEntries()) {
    let plain: Record<string, unknown> | null = null;
    try {
      plain = resealedMemoryConfig(entry.config, vault, PLAIN);
    } catch {
      // A memory the old key cannot open stays as it is; it never stops the password change.
    }
    if (plain !== null) opened.set(entry.id, plain);
  }
  await change();
  for (const [id, plain] of opened) vault.updateEntry(id, { config: resealedMemoryConfig(plain, PLAIN, vault)! });
}
