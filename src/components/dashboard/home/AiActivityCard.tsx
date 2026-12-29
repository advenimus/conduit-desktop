import { useMemo } from "react";
import { StatusText, Timeline, TimelineItem } from "@conduit/design-system";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import { bringVaultToFront } from "../../../lib/vaultFront";
import { useSessionStore } from "../../../stores/sessionStore";
import { formatRelativeTime } from "../relativeTime";
import { actionLabel, activityTarget, outcomeLabel } from "./aiActivityLabels";
import { useAiActivityFeed } from "./homeFeeds";
import { HomeTray } from "./HomeSection";
import { useHomeVaults, vaultLabel } from "./homeVaults";
import { selectSessions } from "./storeSelectors";

async function openEntryInfo(entryId: string, vaultId: string): Promise<void> {
  await bringVaultToFront(vaultId);
  openDashboardForEntry(entryId);
}

/** Agent activity, in the words of the Agent activity view. Polls only while `active` (the Home view is its pane's active tab). */
export default function AiActivityCard({ active = true }: { active?: boolean }) {
  const items = useAiActivityFeed(active);
  const homeVaults = useHomeVaults();
  const sessions = useSessionStore(selectSessions);
  const located = useMemo(() => new Map(homeVaults.flatMap((h) => h.entries.map((e) => [e.id, { entry: e, vaultId: h.vault.id }] as const))), [homeVaults]);
  const entryNames = useMemo(() => new Map([...located].map(([id, l]) => [id, l.entry.name])), [located]);
  // A tab may outlive its vault's lock, and its name is the entry's.
  const sessionTitles = useMemo(
    () => new Map(sessions.filter((s) => !s.vaultId || homeVaults.some((h) => h.vault.id === s.vaultId)).map((s) => [s.id, s.title])),
    [sessions, homeVaults],
  );

  if (!items || items.length === 0) return null;
  return (
    <HomeTray title="Agent activity" hint="Tool calls agents made on this device" inRow>
      <Timeline>
        {items.map((item, index) => {
          const outcome = outcomeLabel(item.outcome);
          const found = item.entryId ? located.get(item.entryId) : undefined;
          const vaultName = found && vaultLabel(homeVaults, found.vaultId);
          return (
            <TimelineItem
              key={`${item.at}-${index}`}
              subject={activityTarget(item, entryNames, sessionTitles)}
              place={vaultName && <span data-home-vault="">{vaultName}</span>}
              outcome={outcome && <StatusText tone={outcome.tone}>{outcome.text}</StatusText>}
              time={formatRelativeTime(item.at)}
              onClick={found ? () => void openEntryInfo(found.entry.id, found.vaultId) : undefined}
            >
              {actionLabel(item.tool)}
            </TimelineItem>
          );
        })}
      </Timeline>
    </HomeTray>
  );
}
