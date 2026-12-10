import { useMemo } from "react";
import type { EntryMeta } from "../../../types/entry";
import { Card, SectionHeader } from "../../ui";
import TypeTiles, { TYPE_TILE_ORDER, countByType } from "../TypeTiles";

/** The Overview card beside Vault status: a tile per type that has entries, so the tiles add up to the entries Home counts; hidden when there are none. */
export default function OverviewCard({ entries }: { entries: readonly EntryMeta[] }) {
  const counts = useMemo(() => countByType(entries), [entries]);
  if (!TYPE_TILE_ORDER.some((type) => (counts[type] ?? 0) > 0)) return null;
  return (
    <Card>
      <SectionHeader title="Overview" />
      <TypeTiles counts={counts} className="grid-cols-3" />
    </Card>
  );
}
