/** One search over every open vault: hits grouped by the vault they are in, and the vaults it could not read. */

import type { EntryMeta } from "../../types/entry";
import type { PanelVault } from "./panel-vaults";

export interface VaultHits {
  readonly vault: PanelVault;
  readonly hits: readonly EntryMeta[];
}

export interface VaultSearch {
  readonly results: readonly VaultHits[];
  /** How many vaults were searched. */
  readonly searched: number;
  /** Locked vaults, and vaults held open but not readable here, which were not searched. */
  readonly skipped: readonly PanelVault[];
}

/** The tree's search: an entry's name, host or user name contains the query, case ignored. */
export function matchesQuery(entry: EntryMeta, query: string): boolean {
  const q = query.toLowerCase();
  return (
    entry.name.toLowerCase().includes(q) ||
    Boolean(entry.host && entry.host.toLowerCase().includes(q)) ||
    Boolean(entry.username && entry.username.toLowerCase().includes(q))
  );
}

export function searchVaults(
  vaults: readonly PanelVault[],
  entriesOf: (vaultId: string) => readonly EntryMeta[],
  query: string,
  favoritesOnly: boolean,
): VaultSearch {
  const readable = vaults.filter((v) => v.state === "open" && v.vaultId !== null);
  const results = readable.flatMap((vault) => {
    const hits = entriesOf(vault.vaultId!).filter((e) => (!query || matchesQuery(e, query)) && (!favoritesOnly || e.is_favorite));
    return hits.length > 0 ? [{ vault, hits }] : [];
  });
  return { results, searched: readable.length, skipped: vaults.filter((v) => v.state !== "open") };
}

function listNames(names: readonly string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function skippedNote(skipped: readonly PanelVault[]): string | null {
  if (skipped.length === 0) return null;
  if (skipped.length === 1) return `${skipped[0].name} is locked, so it was not searched.`;
  return `${skipped.length} locked vaults were not searched: ${listNames(skipped.map((v) => v.name))}.`;
}
