import { HOME_SECTION_IDS, type HomeSectionId } from "../../types/dashboard";
import { PageHeader } from "../ui";
import AiActivityCard from "./home/AiActivityCard";
import AgentLearningsCard, { useAgentLearnings } from "./home/AgentLearningsCard";
import AttentionCard from "./home/AttentionCard";
import CustomizeMenu from "./home/CustomizeMenu";
import FavoritesCard from "./home/FavoritesCard";
import RecentConnectionsCard from "./home/RecentConnectionsCard";
import WelcomeBlock from "./home/WelcomeBlock";
import { bumpHistoryVersion } from "./home/homeFeeds";
import { useHomeVaults, type HomeVault } from "./home/homeVaults";
import { useHomeSettings } from "./home/useHomeSettings";

/**
 * Home (docs/DASHBOARD.md 4): every open vault at once, in one column. What needs a person leads
 * (Needs attention, then agent edits waiting for review), then the lists. Every section lists rows from all open vaults, naming the vault on each row when
 * several are open; a hidden or empty section takes no space. `active` is false while the Home tab is
 * mounted behind another tab; the sections then stop loading.
 */
export default function DashboardOverview({ active = true }: { active?: boolean }) {
  const homeVaults = useHomeVaults();
  const { settings, loaded } = useHomeSettings();
  const learnings = useAgentLearnings();

  if (homeVaults.every((h) => h.entries.length === 0 && h.folders.length === 0)) return <WelcomeBlock />;

  const shown = (id: HomeSectionId) => loaded && !settings.hidden.includes(id);
  const allHidden = HOME_SECTION_IDS.every((id) => settings.hidden.includes(id));

  return (
    <div data-cv-home="" className="@container flex h-full flex-1 flex-col overflow-y-auto bg-editor [--row-surface:var(--c-editor)]">
      <div className="mx-auto flex w-full max-w-content flex-col gap-8 px-6 py-8">
        <PageHeader
          title={homeTitle(homeVaults)}
          meta={<span data-cv-home-counts="">{countsText(homeVaults)}</span>}
          actions={<CustomizeMenu onHistoryCleared={bumpHistoryVersion} />}
        />
        {loaded && allHidden && <p className="text-body text-ink-muted">All sections are hidden. Use Customize to show them.</p>}
        {shown("attention") && <AttentionCard settings={settings} />}
        {shown("agent-learnings") && learnings.unseen > 0 && <AgentLearningsCard learnings={learnings} />}
        {shown("recent") && <RecentConnectionsCard active={active} />}
        {shown("favorites") && <FavoritesCard />}
        {shown("ai-activity") && <AiActivityCard active={active} />}
        {shown("agent-learnings") && learnings.unseen === 0 && <AgentLearningsCard learnings={learnings} />}
      </div>
    </div>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function homeTitle(homeVaults: readonly HomeVault[]): string {
  return homeVaults.length === 1 ? homeVaults[0].vault.name : "Home";
}

/** One vault: "19 entries and 5 folders". Several: each vault by name with its entry count. */
function countsText(homeVaults: readonly HomeVault[]): string {
  if (homeVaults.length === 1) {
    const { entries, folders } = homeVaults[0];
    const entryText = plural(entries.length, "entry", "entries");
    return folders.length === 0 ? entryText : `${entryText} and ${plural(folders.length, "folder", "folders")}`;
  }
  return homeVaults.map((h) => `${h.vault.name}: ${plural(h.entries.length, "entry", "entries")}`).join(" · ");
}
