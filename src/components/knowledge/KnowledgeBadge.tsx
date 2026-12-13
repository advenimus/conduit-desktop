import { useMemo } from "react";
import { hasUnseenAgentEdit, readKb } from "../../lib/kb";
import { NotesIcon } from "../../lib/icons";
import type { EntryMeta } from "../../types/entry";

export interface KnowledgeCount {
  count: number;
  unseen: boolean;
}

/** Articles per asset (by parent) and per folder (folder articles) of one vault, for its tree's badges. */
export function useKnowledgeCounts(hiddenEntries: readonly EntryMeta[]): Map<string, KnowledgeCount> {
  return useMemo(() => {
    const counts = new Map<string, KnowledgeCount>();
    for (const e of hiddenEntries) {
      const kb = e.entry_type === "document" ? readKb(e.config) : null;
      if (!kb || kb.status === "archived" || kb.kind === "changelog") continue;
      const owner = kb.scope === "asset" ? e.parent_entry_id : kb.scope === "folder" ? e.folder_id : null;
      if (!owner) continue;
      const prev = counts.get(owner) ?? { count: 0, unseen: false };
      counts.set(owner, { count: prev.count + 1, unseen: prev.unseen || hasUnseenAgentEdit(kb) });
    }
    return counts;
  }, [hiddenEntries]);
}

export default function KnowledgeBadge({ info }: { info: KnowledgeCount | undefined }) {
  if (!info) return null;
  return (
    <span
      className="flex shrink-0 items-center gap-1 text-meta tabular-nums text-ink-muted"
      title={`${info.count} knowledge ${info.count === 1 ? "article" : "articles"}${info.unseen ? ", agent edits to review" : ""}`}
      data-cv-kb-badge={info.count}
    >
      <NotesIcon size={12} className="shrink-0" />
      {info.count}
      {info.unseen && <span className="size-1.5 rounded-full bg-info" />}
    </span>
  );
}
