import { HOME_SECTION_IDS, type HomeSectionId } from "../../types/dashboard";
import { cx, PageHeader } from "@conduit/design-system";
import { useFadingScrollbar } from "../../hooks/useFadingScrollbar";
import AiActivityCard from "./home/AiActivityCard";
import AgentLearningsCard, { useAgentLearnings } from "./home/AgentLearningsCard";
import { arriveProps, Arriving, useArriving, useFactsArrived } from "./home/arrive";
import AttentionCard from "./home/AttentionCard";
import CustomizeMenu from "./home/CustomizeMenu";
import FavoritesCard from "./home/FavoritesCard";
import NothingYet from "./home/NothingYet";
import OpenNowSection from "./home/OpenNowSection";
import RecentConnectionsCard from "./home/RecentConnectionsCard";
import WelcomeBlock from "./home/WelcomeBlock";
import { bumpHistoryVersion, useFeedsKnown } from "./home/homeFeeds";
import { useHomeVaults, type HomeVault } from "./home/homeVaults";
import { useAttention } from "./home/useAttention";
import { useHomeSettings } from "./home/useHomeSettings";

// Two in a row while both have something to show; the one that is left takes the whole width.
const PAIR = "grid gap-x-3.5 gap-y-6 empty:hidden @min-[49rem]:has-[>:nth-child(2)]:grid-cols-2";
// Recently connected takes more where Agent activity can spare it. Not with several vaults: then both name one in each row.
const PAIR_ONE_VAULT = "@min-[54rem]:has-[>:nth-child(2)]:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]";
// The scroll bar's 8px always stay free on the right, so the space there is that much less and both margins are equal.
const MARGINS = "pt-6 pr-2 pb-10 pl-4 @xl:pt-8 @xl:pr-6 @xl:pl-8";

/** Home, or the welcome while no open vault holds anything. The welcome loads nothing. */
export default function DashboardOverview({ active = true }: { active?: boolean }) {
  const homeVaults = useHomeVaults();
  if (homeVaults.every((h) => h.entries.length === 0 && h.folders.length === 0)) return <WelcomeBlock />;
  return <HomePage active={active} homeVaults={homeVaults} />;
}

/**
 * Every open vault on one page. What needs a person leads (Needs attention, then agent edits waiting
 * for review), then what is open, then the ways back to the rest. Every row and card names its vault when
 * several are open; a hidden or empty section takes no space. `active` is false while the Home tab is
 * mounted behind another tab; the sections then stop loading.
 */
function HomePage({ active, homeVaults }: { active: boolean; homeVaults: readonly HomeVault[] }) {
  const { settings, loaded } = useHomeSettings();
  const learnings = useAgentLearnings();
  const shown = (id: HomeSectionId) => loaded && !settings.hidden.includes(id);
  const attention = useAttention(settings, shown("attention"));
  const feedsKnown = useFeedsKnown(active, { recent: shown("recent"), aiActivity: shown("ai-activity") });
  const known = loaded && attention.known && feedsKnown;
  const arrived = useFactsArrived(active, known);
  const arriving = useArriving(homeVaults.map((h) => h.vault.id), active, arrived);
  const row = arriveProps(arriving);
  const onScroll = useFadingScrollbar();

  const allHidden = HOME_SECTION_IDS.every((id) => settings.hidden.includes(id));

  return (
    <div data-cv-home="" onScroll={onScroll} className="scrollbar-autohide @container flex h-full flex-1 flex-col overflow-x-hidden overflow-y-auto bg-sheet [scrollbar-gutter:stable]">
      {/* The fade sets --sb-opacity on every frame. Set again here, it stops: the whole page would be styled again each time. */}
      <div className={cx("mx-auto flex w-full max-w-page grow flex-col gap-6 [--sb-opacity:0]", MARGINS)}>
        <PageHeader
          title={homeTitle(homeVaults)}
          meta={<span data-cv-home-counts="">{countsText(homeVaults)}</span>}
          actions={<CustomizeMenu onHistoryCleared={bumpHistoryVersion} />}
        />
        {loaded && allHidden && <p className="text-body text-ink-muted">All sections are hidden. Use Customize to show them.</p>}
        {arrived && (
          <Arriving.Provider value={arriving}>
            {shown("attention") && <AttentionCard attention={attention} />}
            {shown("agent-learnings") && learnings.unseen > 0 && <AgentLearningsCard learnings={learnings} />}
            {shown("open-now") && <OpenNowSection />}
            {shown("favorites") && <FavoritesCard />}
            <div style={row.style} className={cx(row.className, PAIR, homeVaults.length === 1 && PAIR_ONE_VAULT)}>
              {shown("recent") && <RecentConnectionsCard active={active} openNowShown={shown("open-now")} />}
              {shown("ai-activity") && <AiActivityCard active={active} />}
            </div>
            {shown("agent-learnings") && learnings.unseen === 0 && <AgentLearningsCard learnings={learnings} />}
            {known && !allHidden && <NothingYet active={active} shown={shown} attention={attention} learnings={learnings} />}
          </Arriving.Provider>
        )}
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
