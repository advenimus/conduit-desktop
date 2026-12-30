/**
 * The entry store's lists per open vault. The top-level lists (entries, hiddenEntries, folders)
 * belong to one vault, `shownVaultId`, which today's single-vault screens read; every other open
 * vault's lists sit in `byVault` under its id.
 */

import type { EntryMeta, FolderData } from "../types/entry";

export interface VaultEntries {
  readonly entries: EntryMeta[];
  readonly hiddenEntries: EntryMeta[];
  readonly folders: FolderData[];
}

export interface VaultEntriesShape extends VaultEntries {
  readonly byVault: Readonly<Record<string, VaultEntries>>;
  /** The vault the top-level lists belong to; null before the first load, when they are the front vault's. */
  readonly shownVaultId: string | null;
}

export const NO_ENTRIES: VaultEntries = Object.freeze({ entries: [], hiddenEntries: [], folders: [] });

/** Whether `vaultId` (null: the vault in front, as callers that name none mean) owns the top-level lists. */
export function ownsTopLevel(state: Pick<VaultEntriesShape, "shownVaultId">, vaultId: string | null, frontId: string | null): boolean {
  return vaultId === null || vaultId === (state.shownVaultId ?? frontId);
}

/** One vault's lists. `frontId` stands in for the shown vault before the first load. */
export function vaultEntriesOf(state: VaultEntriesShape, vaultId: string | null, frontId: string | null = null): VaultEntries {
  if (ownsTopLevel(state, vaultId, frontId)) return { entries: state.entries, hiddenEntries: state.hiddenEntries, folders: state.folders };
  return state.byVault[vaultId!] ?? NO_ENTRIES;
}

/** The store write that changes one vault's lists and leaves every other vault's alone. */
export function patchVaultEntries(
  state: VaultEntriesShape,
  vaultId: string | null,
  frontId: string | null,
  change: (lists: VaultEntries) => Partial<VaultEntries>,
): Partial<VaultEntriesShape> {
  const lists = vaultEntriesOf(state, vaultId, frontId);
  if (ownsTopLevel(state, vaultId, frontId)) return change(lists);
  return { byVault: { ...state.byVault, [vaultId!]: { ...lists, ...change(lists) } } };
}
