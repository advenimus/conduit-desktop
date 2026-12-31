import { Button, cx, EmptyState } from "@conduit/design-system";
import type { HomeSectionId } from "../../../types/dashboard";
import type { AgentLearnings } from "./AgentLearningsCard";
import { useArrive } from "./arrive";
import { useFavorites } from "./FavoritesCard";
import { useAiActivityFeed } from "./homeFeeds";
import { useOpenNow, useRecentEntries } from "./openNow";
import type { Attention } from "./useAttention";

interface NothingYetProps {
  active: boolean;
  shown: (id: HomeSectionId) => boolean;
  attention: Attention;
  learnings: AgentLearnings;
}

/** Stands under the title while no section has anything to show, as in a vault nobody has used yet. */
export default function NothingYet({ active, shown, attention, learnings }: NothingYetProps) {
  const openNow = useOpenNow();
  const favorites = useFavorites();
  const recent = useRecentEntries(active && shown("recent"), shown("open-now"));
  const activity = useAiActivityFeed(active && shown("ai-activity"));
  const arrive = useArrive();

  const sections: readonly (readonly [HomeSectionId, readonly unknown[] | null])[] = [
    ["attention", attention.items],
    ["open-now", openNow],
    ["favorites", favorites],
    ["recent", recent],
    ["ai-activity", activity],
    ["agent-learnings", learnings.recent],
  ];
  if (sections.some(([id, items]) => shown(id) && items !== null && items.length > 0)) return null;

  return (
    // Set off by the title's height, so it stands in the middle of the page.
    <div data-cv-home-nothing="" style={arrive.style} className={cx(arrive.className, "m-auto pb-24")}>
      <EmptyState
        title="Nothing here yet"
        description="Entries you open or star show up here."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => document.dispatchEvent(new CustomEvent("conduit:new-entry"))}>New entry</Button>
            <Button onClick={() => document.dispatchEvent(new CustomEvent("conduit:quick-connect"))}>Quick Connect</Button>
          </div>
        }
      />
    </div>
  );
}
