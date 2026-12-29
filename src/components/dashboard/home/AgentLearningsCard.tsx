import { useMemo } from "react";
import { useVaultStore } from "../../../stores/vaultStore";
import { bringVaultToFront } from "../../../lib/vaultFront";
import { errorText } from "../../../lib/errorText";
import { toast } from "../../common/Toast";
import { openKnowledgeView } from "../../../lib/openDashboard";
import { needsReview, readKb } from "../../../lib/kb";
import { useHomeMemories } from "../../../lib/memoryHome";
import { useHomeVaults } from "./homeVaults";
import { mergeLearnings } from "./learnings";
import MemoryRow from "./MemoryRow";
import { Button } from "@conduit/design-system";
import { HomeTray } from "./HomeSection";
import ArticleRow from "../../knowledge/ArticleRow";

const SHOWN = 5;

export type AgentLearnings = ReturnType<typeof useAgentLearnings>;

/** What agents recently wrote into the knowledge base and memory of every open vault, and which articles wait for review. */
export function useAgentLearnings() {
  const homeVaults = useHomeVaults();
  const frontId = useVaultStore((s) => s.activeVaultId);
  const { memories, undo } = useHomeMemories();

  const { articles, waiting } = useMemo(() => {
    const live = homeVaults
      .flatMap((h) => h.hiddenEntries.map((entry) => ({ entry, kb: readKb(entry.config), home: h })))
      .filter((a): a is { entry: typeof a.entry; kb: NonNullable<typeof a.kb>; home: typeof a.home } =>
        !!a.kb && a.entry.entry_type === "document" && a.kb.status !== "archived")
      .map((a) => ({ ...a, at: a.kb.last_editor?.at ?? a.entry.updated_at }));
    return { articles: live.filter((a) => a.kb.last_editor?.kind === "agent"), waiting: live.filter((a) => needsReview(a.kb)) };
  }, [homeVaults]);

  const recent = useMemo(
    () => (waiting.length > 0 ? mergeLearnings(waiting, [], SHOWN) : mergeLearnings(articles, memories, SHOWN)),
    [waiting, articles, memories],
  );
  // The Knowledge view shows the vault in front: it stays while it has articles to review, else the newest one's vault comes to front.
  const reviewVaultId = useMemo(() => {
    if (waiting.length === 0 || waiting.some((a) => a.home.vault.id === frontId)) return null;
    return waiting.reduce((newest, a) => (a.at > newest.at ? a : newest)).home.vault.id;
  }, [waiting, frontId]);
  return { homeVaults, recent, unseen: waiting.length, reviewVaultId, undo };
}

async function openReview(vaultId: string | null): Promise<void> {
  try {
    await bringVaultToFront(vaultId);
  } catch (err) {
    toast.error("Couldn't show the articles to review", errorText(err, "Their vault could not be shown."));
    return;
  }
  openKnowledgeView();
}

/**
 * Agent learnings. While articles wait for review (the Knowledge view's queue) it is titled "Needs review",
 * lists only those and Home puts it first (DashboardOverview); otherwise it is the last list, of the newest learnings.
 */
export default function AgentLearningsCard({ learnings }: { learnings: AgentLearnings }) {
  const { homeVaults, recent, unseen, reviewVaultId, undo } = learnings;
  if (recent.length === 0) return null;
  const several = homeVaults.length > 1;
  const contextOf = (a: Extract<(typeof recent)[number], { kind: "article" }>["item"]): string | null => {
    const where = a.kb.scope === "asset" ? a.home.entries.find((e) => e.id === a.entry.parent_entry_id)?.name ?? null : a.kb.scope === "vault" ? "Vault" : null;
    if (!several) return where;
    return where === null || where === "Vault" ? a.home.vault.name : `${where} · ${a.home.vault.name}`;
  };

  return (
    <HomeTray
      title={unseen ? "Needs review" : "Agent learnings"}
      meta={unseen ? `${unseen} ${unseen === 1 ? "article" : "articles"} to review` : <span className="hidden @xl:inline">Knowledge and memories agents wrote</span>}
      actions={
        <Button size="sm" onClick={() => void openReview(reviewVaultId)}>
          {unseen ? "Review" : "All knowledge"}
        </Button>
      }
    >
      {recent.map((row) =>
        row.kind === "memory" ? (
          <MemoryRow
            key={`memory:${row.item.vault.id}:${row.item.id}`}
            memory={row.item}
            vaultName={several ? row.item.vault.name : null}
            onUndo={() => void undo(row.item)}
          />
        ) : (
          <ArticleRow
            key={`${row.item.home.vault.id}:${row.item.entry.id}`}
            entry={row.item.entry}
            kb={row.item.kb}
            context={contextOf(row.item)}
            vaultId={row.item.home.vault.id}
          />
        ),
      )}
    </HomeTray>
  );
}
