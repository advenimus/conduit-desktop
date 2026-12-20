import type { EntryType } from "../../types/entry";
import { cx } from "../ui";
import { TYPE_LABELS } from "./home/entryDisplay";

/** One order for the type counts of the folder view. */
export const TYPE_TILE_ORDER: readonly EntryType[] = ["ssh", "rdp", "vnc", "web", "command", "document", "credential"];

/** The counts per type as one text line ("SSH 4 · RDP 2 · Web 1"), in TYPE_TILE_ORDER; nothing when every count is zero. */
export default function TypeTiles({
  counts,
  types = TYPE_TILE_ORDER,
  className,
}: {
  counts: Readonly<Partial<Record<string, number>>>;
  types?: readonly EntryType[];
  className?: string;
}) {
  const shown = TYPE_TILE_ORDER.filter((type) => types.includes(type) && (counts[type] ?? 0) > 0);
  if (shown.length === 0) return null;
  return (
    <p className={cx("text-body tabular-nums text-ink-secondary", className)} data-cv-type-tiles="">
      {shown.map((type, i) => (
        <span key={type} data-cv-type={type}>
          {i > 0 && <span className="text-ink-muted"> · </span>}
          {TYPE_LABELS[type]} <span className="text-ink">{counts[type]}</span>
        </span>
      ))}
    </p>
  );
}

export function countByType(entries: readonly { entry_type: string }[]): Partial<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.entry_type] = (counts[e.entry_type] ?? 0) + 1;
  return counts;
}
