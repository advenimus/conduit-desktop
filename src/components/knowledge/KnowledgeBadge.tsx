import { useMemo } from "react";
import { hasUnseenAgentEdit, readKb } from "../../lib/kb";
import type { EntryMeta } from "../../types/entry";

export interface KnowledgeCount {
  count: number;
  unseen: boolean;
}

/** Articles per asset (by parent) and per folder (folder articles) of one vault, and whether an agent edit waits for review. */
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

/** In a tree row only an agent edit waiting for review shows, as one dot; counts belong on the entry and folder pages. */
export default function KnowledgeBadge({ info }: { info: KnowledgeCount | undefined }) {
  if (!info?.unseen) return null;
  return (
    <span className="flex size-4 shrink-0 items-center justify-center" title="Agent edits to review" data-cv-kb-unseen="">
      <span className="size-1.5 rounded-full bg-info forced-colors:bg-[CanvasText]" />
    </span>
  );
}
