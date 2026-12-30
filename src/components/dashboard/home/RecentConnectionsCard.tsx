import { ListRow, StatusDot } from "@conduit/design-system";
import EntryTypeChip from "../../entries/EntryTypeChip";
import { formatRelativeTime } from "../relativeTime";
import { EntryRowActions, HomeRowLabel, openHomeEntry, useHomeAddress } from "./entryDisplay";
import { HomeTray } from "./HomeSection";
import { useHomeVaults, vaultLabel } from "./homeVaults";
import { useRecentEntries, type RecentEntry } from "./openNow";

/** An open session shows the connected dot, a failed last try the warning mark; the time beside it says when. */
function RecentState({ item }: { item: RecentEntry }) {
  if (item.lastOutcome === "open") return <StatusDot state="connected" title="Open now" />;
  if (item.lastOutcome === "failed") return <StatusDot state="disconnected" title="Last connection failed" />;
  return null;
}

interface RecentConnectionsCardProps {
  /** Loads only while the Home view is its pane's active tab. */
  active?: boolean;
  /** Open sessions have a section of their own on the page, so they are not repeated here. */
  openNowShown?: boolean;
}

/** Recently connected in every open vault. */
export default function RecentConnectionsCard({ active = true, openNowShown = true }: RecentConnectionsCardProps) {
  const homeVaults = useHomeVaults();
  const addressOf = useHomeAddress();
  const rows = useRecentEntries(active, openNowShown);

  if (!rows || rows.length === 0) return null;
  return (
    <HomeTray title="Recently connected" inRow>
      {rows.map((item) => (
        <ListRow
          key={`${item.vaultId}:${item.entryId}`}
          size="lg"
          leading={<EntryTypeChip entry={item.entry} />}
          meta={
            <>
              <RecentState item={item} />
              {item.lastOutcome === "open" ? "Now" : formatRelativeTime(item.lastStartedAt)}
            </>
          }
          onClick={() => void openHomeEntry(item.entry, item.vaultId)}
          trailingOverlay
          trailing={<EntryRowActions entryId={item.entryId} vaultId={item.vaultId} />}
        >
          <HomeRowLabel address={addressOf(item.entry)} vaultName={vaultLabel(homeVaults, item.vaultId)}>
            {item.entry.name}
          </HomeRowLabel>
        </ListRow>
      ))}
    </HomeTray>
  );
}
