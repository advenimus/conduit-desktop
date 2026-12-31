import { useCallback, useMemo } from "react";
import { isNumeric, TREE_INDENT_PX } from "@conduit/design-system";
import { useOpenEntryIds } from "../../../lib/openEntries";
import { useShellStore } from "../../../stores/shellStore";
import type { EntryMeta, FolderData } from "../../../types/entry";
import { useAddressOnRight } from "../../vault-panel/panelSettings";
import { entryAddress } from "../entryAddress";
import { entryCountsByFolder } from "../treeCounts";

/** In a narrower pane every address would be cut short, and the names need the room. */
const ADDRESS_MIN_PANE_PX = 260;
/** What a row needs beside its indent before a host or a user name, which can be cut, is worth drawing. */
const WORDS_MIN_PANE_PX = 264;

export interface RowFacts {
  /** The address of an entry that has one; empty while a person has addresses turned off. */
  readonly addresses: ReadonlyMap<string, string>;
  /** Whether the pane has room for this address that deep in the tree. */
  readonly hasRoomFor: (address: string, depth: number) => boolean;
  /** How many entries each folder holds. */
  readonly counts: ReadonlyMap<string, number>;
  /** The entries with an open session. */
  readonly open: ReadonlySet<string>;
}

const NO_ADDRESSES: ReadonlyMap<string, string> = new Map();

/** What a tree says beside its names. Each part stays the same object until what it says changes. */
export function useRowFacts(vaultId: string | null, entries: readonly EntryMeta[], folders: readonly FolderData[]): RowFacts {
  const wanted = useAddressOnRight();
  const roomForAddresses = useShellStore((s) => s.vaultWidth >= ADDRESS_MIN_PANE_PX);
  // By depth and not by each name's width, so the rows of one folder agree.
  const wordsDownTo = useShellStore((s) => Math.floor((s.vaultWidth - WORDS_MIN_PANE_PX) / TREE_INDENT_PX));
  const hasRoomFor = useCallback(
    (address: string, depth: number) => roomForAddresses && (isNumeric(address) || depth <= wordsDownTo),
    [roomForAddresses, wordsDownTo],
  );
  const open = useOpenEntryIds(vaultId);
  const counts = useMemo(() => entryCountsByFolder(entries, folders), [entries, folders]);
  const addresses = useMemo(() => {
    if (!wanted) return NO_ADDRESSES;
    const found = new Map<string, string>();
    for (const entry of entries) {
      const address = entryAddress(entry);
      if (address !== null) found.set(entry.id, address);
    }
    return found;
  }, [wanted, entries]);
  return { addresses, hasRoomFor, counts, open };
}
