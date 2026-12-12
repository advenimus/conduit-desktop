import { useMemo } from "react";
import { openKnowledgeView } from "../../../lib/openDashboard";
import { hasUnseenAgentEdit, readKb } from "../../../lib/kb";
import { useHomeMemories } from "../../../lib/memoryHome";
import { useHomeVaults } from "./homeVaults";
import { mergeLearnings } from "./learnings";
import MemoryRow from "./MemoryRow";
import { Button, Card, SectionHeader } from "../../ui";
import ArticleRow from "../../knowledge/ArticleRow";

const SHOWN = 5;

/** What agents recently wrote into the knowledge base and memory of every open vault, and how much of it is waiting for review. */
export default function AgentLearningsCard({ className }: { className?: string }) {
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

  if (recent.length === 0) return null;
  const several = homeVaults.length > 1;
  const contextOf = (a: (typeof articles)[number]): string | null => {
    const where = a.kb.scope === "asset" ? a.home.entries.find((e) => e.id === a.entry.parent_entry_id)?.name ?? null : a.kb.scope === "vault" ? "Vault" : null;
    if (!several) return where;
    return where === null || where === "Vault" ? a.home.vault.name : `${where} · ${a.home.vault.name}`;
  };

  return (
    <Card className={className}>
      <div className="flex items-start justify-between gap-2">
        <SectionHeader
          title="Agent learnings"
          description={unseen ? `${unseen} ${unseen === 1 ? "edit" : "edits"} waiting for your review` : "Recent knowledge and memories written by AI agents"}
        />
        <Button size="sm" onClick={openKnowledgeView}>
          {unseen ? "Review" : "All knowledge"}
        </Button>
      </div>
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
    </Card>
  );
}
