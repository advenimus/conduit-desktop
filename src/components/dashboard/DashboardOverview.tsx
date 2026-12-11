import { useAuthStore } from "../../stores/authStore";
import { HOME_SECTION_IDS, type HomeSectionId } from "../../types/dashboard";
import AiActivityCard from "./home/AiActivityCard";
import AgentLearningsCard from "./home/AgentLearningsCard";
import AttentionCard from "./home/AttentionCard";
import CustomizeMenu from "./home/CustomizeMenu";
import FavoritesCard from "./home/FavoritesCard";
import RecentConnectionsCard from "./home/RecentConnectionsCard";
import WelcomeBlock from "./home/WelcomeBlock";
import { bumpHistoryVersion } from "./home/homeFeeds";
import { useHomeVaults, type HomeVault } from "./home/homeVaults";
import { useHomeSettings } from "./home/useHomeSettings";

/**
 * Home (docs/DASHBOARD.md 4): every open vault at once. The header counts each vault by name, and
 * every card lists rows from all of them, naming the vault on each row when several are open. A
 * hidden or empty card takes no cell. The grid follows the pane width, since Home also fills split
 * panes. `active` is false while the Home tab is mounted behind another tab; the cards then stop loading.
 */
export default function DashboardOverview({ active = true }: { active?: boolean }) {
  const homeVaults = useHomeVaults();
  const { settings, loaded } = useHomeSettings();

  if (homeVaults.every((h) => h.entries.length === 0 && h.folders.length === 0)) return <WelcomeBlock />;

  const shown = (id: HomeSectionId) => loaded && !settings.hidden.includes(id);
  const allHidden = HOME_SECTION_IDS.every((id) => settings.hidden.includes(id));

  return (
    <div className="@container flex-1 flex flex-col bg-editor overflow-y-auto h-full">
      <div className="max-w-4xl w-full mx-auto p-6 space-y-6">
        <HomeHeader homeVaults={homeVaults} onHistoryCleared={bumpHistoryVersion} />
        {loaded && allHidden && <p className="text-label text-ink-faint">All sections are hidden. Use Customize to show them.</p>}
        <div className="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-2">
          {shown("recent") && <RecentConnectionsCard active={active} />}
          {shown("favorites") && <FavoritesCard />}
          {shown("attention") && <AttentionCard settings={settings} />}
          {shown("ai-activity") && <AiActivityCard className="@2xl:col-span-2" active={active} />}
          {shown("agent-learnings") && <AgentLearningsCard className="@2xl:col-span-2" />}
        </div>
      </div>
    </div>
  );
}

function countText(home: HomeVault): string {
  const n = home.entries.length;
  return `${home.vault.name}: ${n} ${n === 1 ? "entry" : "entries"}`;
}

function HomeHeader({ homeVaults, onHistoryCleared }: { homeVaults: readonly HomeVault[]; onHistoryCleared: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  const displayName = profile?.display_name?.split(/\s+/)[0] || null;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-title font-semibold text-ink">Welcome back{displayName ? `, ${displayName}` : ""}</h1>
        <p data-cv-home-counts="" className="text-body text-ink-muted mt-1">
          {homeVaults.map(countText).join(" · ")}
        </p>
      </div>
      <CustomizeMenu onHistoryCleared={onHistoryCleared} />
    </div>
  );
}
