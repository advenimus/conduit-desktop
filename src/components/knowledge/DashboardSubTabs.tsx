import { useCallback, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { readKb } from "../../lib/kb";
import { articleTabKey, selectArticleTabs, useArticleTabsStore } from "../../stores/articleTabsStore";
import { useEntryStore } from "../../stores/entryStore";
import { vaultEntriesOf } from "../../stores/vault-entries";
import { useVaultStore } from "../../stores/vaultStore";
import ConfirmDialog from "../common/ConfirmDialog";
import DocumentView from "../sessions/DocumentView";
import { SubTab, SubTabList } from "@conduit/design-system";
import { KIND_META } from "./kbUi";

interface DashboardSubTabsProps {
  /** The dashboard session these articles open inside. */
  host: string;
  homeLabel: string;
  /** Whether the host tab is the visible one, so only it shows an article's editor. */
  visible: boolean;
  children: ReactNode;
}

/**
 * Articles opened from a dashboard show as sub-tabs of it, like browser tabs, instead of filling the
 * pane's tab bar. The strip appears once an article is open; the dashboard stays the first tab.
 */
export default function DashboardSubTabs({ host, homeLabel, visible, children }: DashboardSubTabsProps) {
  const { open, active } = useArticleTabsStore(useCallback(selectArticleTabs(host), [host]));
  const activate = useArticleTabsStore((s) => s.activate);
  const closeTab = useArticleTabsStore((s) => s.closeTab);
  const frontId = useVaultStore((s) => s.activeVaultId);
  // Each article is read from its own vault's lists, so a change of the vault in front keeps it open.
  const found = useEntryStore(
    useShallow((s) => open.map((tab) => vaultEntriesOf(s, tab.vaultId, frontId).hiddenEntries.find((e) => e.id === tab.articleId))),
  );
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const [confirmClose, setConfirmClose] = useState<string | null>(null);

  const articles = open.flatMap((tab, i) => {
    const entry = found[i];
    return entry ? [{ tab, key: articleTabKey(tab), entry }] : [];
  });
  if (articles.length === 0) return <>{children}</>;
  const shown = articles.some((a) => a.key === active) ? active : null;

  const markDirty = (id: string) => (isDirty: boolean) =>
    setDirty((prev) => {
      if (prev.has(id) === isDirty) return prev;
      const next = new Set(prev);
      if (isDirty) next.add(id);
      else next.delete(id);
      return next;
    });

  const requestClose = (id: string) => (dirty.has(id) ? setConfirmClose(id) : closeTab(host, id));

  return (
    <div className="@container flex h-full min-h-0 flex-1 flex-col bg-sheet">
      {/* The first tab's word starts on the page's edge (PAGE_X), less the tab's own 10px. */}
      <div className="shrink-0 border-b border-hairline px-1.5 pt-1.5 @xl:px-3.5">
        <SubTabList label="Open articles" data-cv-article-tabs={host}>
          <SubTab selected={shown === null} onSelect={() => activate(host, null)} label={homeLabel} />
          {articles.map(({ key, entry }) => {
            const kind = KIND_META[readKb(entry.config)?.kind ?? "facts"] ?? KIND_META.facts;
            return (
              <SubTab
                key={key}
                selected={shown === key}
                onSelect={() => activate(host, key)}
                icon={kind.icon}
                label={entry.name}
                after={dirty.has(key) && <span className="size-1.5 shrink-0 rounded-full bg-warning forced-colors:bg-[CanvasText]" aria-label="Unsaved changes" />}
                onClose={() => requestClose(key)}
                closeLabel={`Close ${entry.name}`}
                title={entry.name}
              />
            );
          })}
        </SubTabList>
      </div>
      {/* Every view stays mounted, so switching tabs keeps scroll position and unsaved edits. */}
      <div className={shown === null ? "flex min-h-0 flex-1 flex-col" : "hidden"}>{children}</div>
      {articles.map(({ tab, key }) => (
        <div key={key} className={shown === key ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <DocumentView entryId={tab.articleId} vaultId={tab.vaultId} isActive={visible && shown === key} onDirtyChange={markDirty(key)} />
        </div>
      ))}
      {confirmClose && (
        <ConfirmDialog
          title="Unsaved changes"
          message="This article has unsaved changes. Close it and discard them?"
          confirmLabel="Discard"
          variant="danger"
          onConfirm={() => {
            closeTab(host, confirmClose);
            markDirty(confirmClose)(false);
            setConfirmClose(null);
          }}
          onCancel={() => setConfirmClose(null)}
        />
      )}
    </div>
  );
}
