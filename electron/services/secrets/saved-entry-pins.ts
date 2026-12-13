/** Pins written when the user saves an entry on this device (destination-pin.ts). */

import { readEmbedded } from '../knowledge/kb-model.js';
import type { SessionVault } from '../session-record.js';
import type { DestinationPins, PinVault } from './destination-pin.js';
import { referencedSecretIds } from './secret-refs.js';

/** Fields that decide where an entry's secrets go, directly or through the credential it resolves to. */
const DESTINATION_FIELDS = ['entry_type', 'host', 'port', 'credential_id', 'parent_entry_id', 'username', 'password', 'private_key'] as const;
const TEXT_FIELDS = ['notes', 'config'] as const;

export interface SavedEntryVault extends PinVault {
  getEntryMeta(id: string): ReturnType<PinVault['getEntryMeta']> & { notes?: string | null };
  listEntries(): readonly { id: string; entry_type: string; config: unknown }[];
}

/** The entry's embedded secrets that its saved notes or body name and that name it as their owner. */
function secretsInText(vault: SavedEntryVault, id: string): string[] {
  const meta = vault.getEntryMeta(id);
  const content = (meta.config as { content?: unknown } | null)?.content;
  const texts = [meta.notes ?? '', typeof content === 'string' ? content : ''];
  const named = new Set(texts.flatMap((t) => [...referencedSecretIds(t)]));
  return vault.listEntries()
    .filter((e) => named.has(e.id) && e.entry_type === 'credential' && readEmbedded(e.config)?.owner_id === id)
    .map((e) => e.id);
}

/**
 * After the user creates or edits entry `id` in this app: the entry is pinned when its destination
 * fields were part of the save (or it is new), and the secrets its notes name when the notes were.
 */
export function pinSavedEntry(
  pins: Pick<DestinationPins, 'pin'>,
  ref: SessionVault,
  vault: SavedEntryVault,
  id: string,
  saved: Readonly<Record<string, unknown>> | 'created',
): void {
  const has = (field: string) => saved === 'created' || Object.prototype.hasOwnProperty.call(saved, field);
  try {
    const ids = [
      ...(DESTINATION_FIELDS.some(has) ? [id] : []),
      ...(TEXT_FIELDS.some(has) ? secretsInText(vault, id) : []),
    ];
    if (ids.length > 0) pins.pin(ref, vault, ids);
  } catch (err) {
    // The save itself is done; without a pin the entry's secrets ask before an agent types them.
    console.warn(`[destination-pins] could not pin a saved entry: ${err instanceof Error ? err.name : 'Error'}`);
  }
}
