import { useMemo } from "react";
import type { EntryMeta } from "../../../types/entry";
import { Tag, ListRow } from "../../ui";
import HomeSection from "./HomeSection";
import { formatRelativeTime } from "../relativeTime";
import { EntryIcon, EntryRowActions, openHomeEntry } from "./entryDisplay";
import { useRecentConnectionsFeed, type VaultRecentConnection } from "./homeFeeds";
import { useHomeVaults, vaultLabel } from "./homeVaults";

function RecentMeta({ item, vaultName }: { item: VaultRecentConnection; vaultName: string | null }) {
  return (
    <>
      {vaultName && <span className="max-w-28 truncate">{vaultName}</span>}
      {item.lastOutcome === "failed" && <Tag tone="danger">Failed</Tag>}
      {item.lastOutcome === "open" ? "Open" : formatRelativeTime(item.lastStartedAt)}
    </>
  );
}

/** Recently connected (docs/DASHBOARD.md 4.3) in every open vault. Loads only while `active` (the Home view is its pane's active tab). */
export default function RecentConnectionsCard({ active = true }: { active?: boolean }) {
  const homeVaults = useHomeVaults();
  const items = useRecentConnectionsFeed(active);

  const rows = useMemo(() => {
    const byVault = new Map(homeVaults.map((h) => [h.vault.id, new Map(h.entries.map((e) => [e.id, e]))]));
    return (items ?? []).flatMap((item) => {
      const entry = byVault.get(item.vaultId)?.get(item.entryId);
      return entry ? [{ item, entry }] : [];
    });
  }, [items, homeVaults]);

  if (rows.length === 0) return null;
  return (
    <HomeSection title="Recently connected">
      <div className="space-y-px">
        {rows.map(({ item, entry }) => (
          <RecentRow key={`${item.vaultId}:${item.entryId}`} item={item} entry={entry} vaultName={vaultLabel(homeVaults, item.vaultId)} />
        ))}
      </div>
    </HomeSection>
  );
}

function RecentRow({ item, entry, vaultName }: { item: VaultRecentConnection; entry: EntryMeta; vaultName: string | null }) {
  return (
    <ListRow
      size="lg"
      leading={<EntryIcon entry={entry} />}
      meta={<RecentMeta item={item} vaultName={vaultName} />}
      onClick={() => void openHomeEntry(entry, item.vaultId)}
      trailingOverlay
      trailing={<EntryRowActions entryId={entry.id} vaultId={item.vaultId} />}
    >
      {entry.name}
    </ListRow>
  );
}
