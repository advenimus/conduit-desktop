import { useMemo } from "react";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import { useVaultStore } from "../../../stores/vaultStore";
import { useHomeVaults, vaultLabel } from "./homeVaults";
import { useSessionStore } from "../../../stores/sessionStore";
import { Tag, ListRow } from "../../ui";
import HomeSection from "./HomeSection";
import { formatRelativeTime } from "../relativeTime";
import { activityTarget, outcomeBadge, toolLabel } from "./aiActivityLabels";
import { EntryIcon } from "./entryDisplay";
import { useAiActivityFeed } from "./homeFeeds";
import { selectSessions } from "./storeSelectors";

async function openEntryInfo(entryId: string, vaultId: string): Promise<void> {
  if (useVaultStore.getState().activeVaultId !== vaultId) await useVaultStore.getState().activateVault(vaultId);
  openDashboardForEntry(entryId);
}

/** AI activity (docs/DASHBOARD.md 4.7). Polls only while `active` (the Home view is its pane's active tab). */
export default function AiActivityCard({ active = true }: { active?: boolean }) {
  const items = useAiActivityFeed(active);
  const homeVaults = useHomeVaults();
  const sessions = useSessionStore(selectSessions);
  const located = useMemo(() => new Map(homeVaults.flatMap((h) => h.entries.map((e) => [e.id, { entry: e, vaultId: h.vault.id }] as const))), [homeVaults]);
  const entryNames = useMemo(() => new Map([...located].map(([id, l]) => [id, l.entry.name])), [located]);
  const sessionTitles = useMemo(() => new Map(sessions.map((s) => [s.id, s.title])), [sessions]);

  if (!items || items.length === 0) return null;
  return (
    <HomeSection title="AI activity" description="Tool calls agents made on this device">
      <div className="space-y-px">
        {items.map((item, index) => {
          const target = activityTarget(item, entryNames, sessionTitles);
          const badge = outcomeBadge(item.outcome);
          const found = item.entryId ? located.get(item.entryId) : undefined;
          const entry = found?.entry;
          const vaultName = found ? vaultLabel(homeVaults, found.vaultId) : null;
          return (
            <ListRow
              key={`${item.at}-${index}`}
              size="lg"
              leading={entry ? <EntryIcon entry={entry} /> : "tool"}
              meta={
                <>
                  {vaultName && <span className="max-w-28 truncate">{vaultName}</span>}
                  {badge && <Tag tone={badge.tone}>{badge.text}</Tag>}
                  {formatRelativeTime(item.at)}
                </>
              }
              onClick={found ? () => void openEntryInfo(found.entry.id, found.vaultId) : undefined}
            >
              {toolLabel(item.tool)}
              {target ? ` · ${target}` : ""}
            </ListRow>
          );
        })}
      </div>
    </HomeSection>
  );
}
