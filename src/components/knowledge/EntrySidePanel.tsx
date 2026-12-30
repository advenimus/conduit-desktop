import { useId, useState } from "react";
import type { EntryMeta } from "../../types/entry";
import MarkdownRenderer from "../markdown/MarkdownRenderer";
import { cx, EmptyState, TabPanel, Tabs, type TabItem } from "@conduit/design-system";
import KnowledgePanel from "./KnowledgePanel";
import { useKnowledge } from "./useKnowledge";
import { PAGE_X } from "../dashboard/pageLayout";

type SideTab = "knowledge" | "notes";

/** The right side of an asset page: its knowledge articles and its notes. */
export default function EntrySidePanel({ entry }: { entry: EntryMeta }) {
  const idBase = useId();
  const knowledge = useKnowledge({ entry_id: entry.id });
  const own = knowledge.filter((k) => k.group === "asset").length;
  const hasNotes = !!entry.notes?.trim();
  const [tab, setTab] = useState<SideTab>(own > 0 || !hasNotes ? "knowledge" : "notes");

  const items: ReadonlyArray<TabItem<SideTab>> = [
    { value: "knowledge", label: "Knowledge", icon: "notes" },
    { value: "notes", label: "Notes", icon: "fileText" },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs idBase={idBase} items={items} value={tab} onChange={setTab} variant="underline" className={PAGE_X} />
      <TabPanel idBase={idBase} value={tab} className={cx("min-h-0 flex-1 overflow-y-auto py-4 allow-select", PAGE_X)}>
        {tab === "knowledge" ? (
          <KnowledgePanel target={{ entryId: entry.id }} />
        ) : hasNotes ? (
          <MarkdownRenderer content={entry.notes!} />
        ) : (
          <EmptyState compact flush title="No notes yet" />
        )}
      </TabPanel>
    </div>
  );
}
