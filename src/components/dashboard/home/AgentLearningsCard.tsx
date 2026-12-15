import { useMemo } from "react";
import { openKnowledgeView } from "../../../lib/openDashboard";
import { hasUnseenAgentEdit, readKb } from "../../../lib/kb";
import { useHomeMemories } from "../../../lib/memoryHome";
import { useHomeVaults } from "./homeVaults";
import { mergeLearnings } from "./learnings";
import MemoryRow from "./MemoryRow";
import { Button } from "../../ui";
import HomeSection from "./HomeSection";
import ArticleRow from "../../knowledge/ArticleRow";

const SHOWN = 5;

export type AgentLearnings = ReturnType<typeof useAgentLearnings>;

/** What agents recently wrote into the knowledge base and memory of every open vault, and how many edits wait for review. */
export function useAgentLearnings() {
  const homeVaults = useHomeVaults();
  const { memories, undo } = useHomeMemories();

  const { articles, unseen } = useMemo(() => {
    const byAgent = homeVaults
      .flatMap((h) => h.hiddenEntries.map((entry) => ({ entry, kb: readKb(entry.config), home: h })))
      .filter((a): a is { entry: typeof a.entry; kb: NonNullable<typeof a.kb>; home: typeof a.home } =>
        !!a.kb && a.entry.entry_type === "document" && a.kb.status !== "archived" && a.kb.last_editor?.kind === "agent")
      .map((a) => ({ ...a, at: a.kb.last_editor!.at }));
    return { articles: byAgent, unseen: byAgent.filter((a) => a.kb.kind !== "changelog" && hasUnseenAgentEdit(a.kb)).length };
  }, [homeVaults]);

  const recent = useMemo(() => mergeLearnings(articles, memories, SHOWN), [articles, memories]);
  return { homeVaults, recent, unseen, undo };
}

/**
 * Agent learnings. While agent edits wait for review it is titled "Needs review" and Home puts it first
 * (DashboardOverview); otherwise it is the last list.
 */
export default function AgentLearningsCard({ learnings }: { learnings: AgentLearnings }) {
  const { homeVaults, recent, unseen, undo } = learnings;
  if (recent.length === 0) return null;
  const several = homeVaults.length > 1;
  const contextOf = (a: Extract<(typeof recent)[number], { kind: "article" }>["item"]): string | null => {
    const where = a.kb.scope === "asset" ? a.home.entries.find((e) => e.id === a.entry.parent_entry_id)?.name ?? null : a.kb.scope === "vault" ? "Vault" : null;
    if (!several) return where;
    return where === null || where === "Vault" ? a.home.vault.name : `${where} · ${a.home.vault.name}`;
  };

  return (
    <HomeSection
      title={unseen ? "Needs review" : "Agent learnings"}
      description={unseen ? `${unseen} agent ${unseen === 1 ? "edit" : "edits"} to review` : "Knowledge and memories agents wrote"}
      actions={
        <Button size="sm" onClick={openKnowledgeView}>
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
          <ArticleRow key={`${row.item.home.vault.id}:${row.item.entry.id}`} entry={row.item.entry} kb={row.item.kb} context={contextOf(row.item)} />
        ),
      )}
    </HomeSection>
  );
}
