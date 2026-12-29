import { useOpenEntryCount } from "../../lib/openEntries";

/** Keeps the line while the vault's entries are still being read, so nothing moves when they arrive. */
const NOT_READ_YET = "\u00a0";

/** The line under an open vault's name: "19 entries, 2 open". */
export default function VaultCount({ vaultId, entries }: { vaultId: string | null; entries: number | null }) {
  const open = useOpenEntryCount(vaultId);
  const words = `${entries} ${entries === 1 ? "entry" : "entries"}${open > 0 ? `, ${open} open` : ""}`;
  return (
    <span data-cv-vault-count="" className="truncate text-meta text-ink-muted tabular-nums">
      {entries === null ? NOT_READ_YET : words}
    </span>
  );
}
