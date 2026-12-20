import { useMemo } from "react";
import type { EntryMeta } from "../../../types/entry";
import { ListRow, StatusDot } from "../../ui";
import HomeSection from "./HomeSection";
import { formatRelativeTime } from "../relativeTime";
import { EntryIcon, EntryRowActions, HomeRowLabel, openHomeEntry } from "./entryDisplay";
import { useRecentConnectionsFeed, type VaultRecentConnection } from "./homeFeeds";
import { useHomeVaults, vaultLabel } from "./homeVaults";

/** An open session shows the connected dot, a failed last try the warning mark; the time says when. */
function RecentState({ item }: { item: VaultRecentConnection }) {
  if (item.lastOutcome === "open") return <StatusDot state="connected" title="Open now" />;
  if (item.lastOutcome === "failed") return <StatusDot state="disconnected" title="Last connection failed" />;
  return null;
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
      meta={item.lastOutcome === "open" ? "Now" : formatRelativeTime(item.lastStartedAt)}
      onClick={() => void openHomeEntry(entry, item.vaultId)}
      trailingOverlay
      trailing={<EntryRowActions entryId={entry.id} vaultId={item.vaultId} />}
    >
      <HomeRowLabel state={<RecentState item={item} />} vaultName={vaultName}>
        {entry.name}
      </HomeRowLabel>
    </ListRow>
  );
}
