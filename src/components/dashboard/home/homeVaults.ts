import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEntryStore, vaultEntriesOf } from "../../../stores/entryStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { EntryMeta, FolderData } from "../../../types/entry";
import { namedOpenVaults, type NamedVault } from "../../vault-panel/named-vaults";

/** One unlocked vault on Home, with its own lists. */
export interface HomeVault {
  readonly vault: NamedVault;
  readonly entries: readonly EntryMeta[];
  readonly hiddenEntries: readonly EntryMeta[];
  readonly folders: readonly FolderData[];
}

/** Every unlocked vault with its lists, in the order opened: Home covers all of them. */
export function useHomeVaults(): readonly HomeVault[] {
  const openVaults = useVaultStore((s) => s.openVaults);
  const frontId = useVaultStore((s) => s.activeVaultId);
  const lists = useEntryStore(useShallow((s) => ({ entries: s.entries, hiddenEntries: s.hiddenEntries, folders: s.folders, byVault: s.byVault, shownVaultId: s.shownVaultId })));
  return useMemo(
    () =>
      namedOpenVaults(openVaults)
        .filter((v) => v.unlocked)
        .map((vault) => {
          const own = vaultEntriesOf({ ...lists, entries: lists.entries ?? [], hiddenEntries: lists.hiddenEntries ?? [], folders: lists.folders ?? [] }, vault.id, frontId);
          return { vault, entries: own.entries, hiddenEntries: own.hiddenEntries, folders: own.folders };
        }),
    [openVaults, lists, frontId],
  );
}

/** A row's vault, said only when several vaults are open (with one, every row is in it). */
export function vaultLabel(homeVaults: readonly HomeVault[], vaultId: string): string | null {
  if (homeVaults.length < 2) return null;
  return homeVaults.find((h) => h.vault.id === vaultId)?.vault.name ?? null;
}
