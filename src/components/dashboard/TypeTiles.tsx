import { cx } from "@conduit/design-system";
import { TYPE_LABELS, entryKindOf, type EntryKind } from "../../lib/entryKind";
import type { EntryMeta } from "../../types/entry";

/** One order for the type counts of the folder view. */
export const TYPE_TILE_ORDER: readonly EntryKind[] = ["ssh", "rdp", "vnc", "web", "command", "document", "credential", "rd_gateway"];

/** The counts per type as one text line ("SSH 4 · RDP 2 · Web 1"), in TYPE_TILE_ORDER; nothing when every count is zero. */
export default function TypeTiles({
  counts,
  types = TYPE_TILE_ORDER,
  className,
}: {
  counts: Readonly<Partial<Record<string, number>>>;
  types?: readonly EntryKind[];
  className?: string;
}) {
  const shown = TYPE_TILE_ORDER.filter((type) => types.includes(type) && (counts[type] ?? 0) > 0);
  if (shown.length === 0) return null;
  return (
    <p className={cx("text-meta leading-6 tabular-nums text-ink-muted", className)} data-cv-type-tiles="">
      {shown.map((type, i) => (
        <span key={type} data-cv-type={type}>
          {i > 0 && " · "}
          {TYPE_LABELS[type]} <span className="font-medium text-ink-secondary">{counts[type]}</span>
        </span>
      ))}
    </p>
  );
}

export function countByType(entries: readonly Pick<EntryMeta, "entry_type" | "credential_type">[]): Partial<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const e of entries) {
    const kind = entryKindOf(e);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}
