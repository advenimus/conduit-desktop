import { useRef, useState } from "react";
import type { KbKind } from "../../lib/kb";
import { useEntryStore } from "../../stores/entryStore";
import MarkdownRenderer from "../markdown/MarkdownRenderer";
import { Button, EmptyState, IconSlot, Menu, MenuItem, Popover, TrayCard } from "@conduit/design-system";
import ArticleRow from "./ArticleRow";
import NewArticleDialog from "./NewArticleDialog";
import { contentOf, KIND_META, NEW_ARTICLE_KINDS, openArticle, withoutRepeatedTitle } from "./kbUi";
import { useKnowledge } from "./useKnowledge";
import { entryInfoSessionId, folderViewSessionId } from "../../lib/dashboardSessions";
import { titleWhenCut } from "../../lib/cutTitle";

type PanelTarget = { entryId: string } | { folderId: string };

const OVERVIEW_PREVIEW_CHARS = 1200;

/** The Knowledge list on an asset or folder page: own articles by kind, then inherited ones. */
export default function KnowledgePanel({ target }: { target: PanelTarget }) {
  const kbTarget = "entryId" in target ? { entry_id: target.entryId } : { folder_id: target.folderId };
  const host = "entryId" in target ? entryInfoSessionId(target.entryId) : folderViewSessionId(target.folderId);
  const items = useKnowledge(kbTarget);
  const folders = useEntryStore((s) => s.folders);
  const pageName = useEntryStore((s) =>
    "entryId" in target ? s.entries.find((e) => e.id === target.entryId)?.name : s.folders.find((f) => f.id === target.folderId)?.name,
  );
  const ownGroup = "folderId" in target ? "folder" : "asset";
  const ownFolderId = "folderId" in target ? target.folderId : null;
  const own = items.filter((i) => i.group === ownGroup && (ownGroup === "asset" || i.folder_id === ownFolderId));
  const inherited = items.filter((i) => !own.includes(i));
  const overview = own.find((i) => i.kb.kind === "overview" && i.kb.pinned);
  const rest = own.filter((i) => i !== overview);
  const byKind = NEW_ARTICLE_KINDS.concat("changelog" as KbKind).map((k) => ({ kind: k, list: rest.filter((i) => i.kb.kind === k) })).filter((g) => g.list.length);

  const [menuOpen, setMenuOpen] = useState(false);
  const [newKind, setNewKind] = useState<KbKind | null>(null);
  const [showInherited, setShowInherited] = useState(true);
  const addRef = useRef<HTMLSpanElement>(null);
  const folderName = (id: string | null) => folders.find((f) => f.id === id)?.name ?? "folder";

  return (
    <div data-cv-knowledge-panel="">
      <div className="flex items-center justify-between gap-3">
        <span className={own.length === 0 ? "text-body text-ink-muted" : "text-meta text-ink-muted tabular-nums"}>
          {own.length === 0 ? "No articles yet" : `${own.length} ${own.length === 1 ? "article" : "articles"}`}
        </span>
        <span ref={addRef}>
          <Button size="sm" icon="plus" onClick={() => setMenuOpen((o) => !o)}>
            Article
          </Button>
        </span>
        <Popover anchorRef={addRef} open={menuOpen} onClose={() => setMenuOpen(false)} placement="bottom-end" padding={false}>
          <Menu onClose={() => setMenuOpen(false)}>
            {NEW_ARTICLE_KINDS.filter((k) => k !== "playbook").map((k) => (
              <MenuItem key={k} icon={KIND_META[k].icon} onSelect={() => setNewKind(k)}>
                {KIND_META[k].label}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      </div>

      {overview && (
        <div className="mt-3" data-cv-kb-overview="">
          {/* The name starts over the text, less the button's own 8px and its line. */}
          <Button variant="ghost" size="sm" className="mb-1 -ml-2.25 max-w-full" onClick={() => void openArticle(overview.entry.id, host)}>
            <span className="truncate" onPointerEnter={titleWhenCut}>
              {overview.entry.name}
            </span>
            <IconSlot icon="pinFilled" size={12} className="shrink-0 text-ink-muted" />
          </Button>
          <MarkdownRenderer
            content={withoutRepeatedTitle(contentOf(overview.entry), [overview.entry.name, ...(pageName ? [pageName] : [])]).slice(0, OVERVIEW_PREVIEW_CHARS)}
          />
        </div>
      )}

      {byKind.map(({ kind, list }) => (
        <TrayCard key={kind} title={KIND_META[kind].plural} className="mt-4">
          {list.map((i) => (
            <ArticleRow key={i.entry.id} entry={i.entry} kb={i.kb} host={host} />
          ))}
        </TrayCard>
      ))}

      {own.length === 0 && !overview && <EmptyState compact flush title="Agents add what they learn here as they work" />}

      {inherited.length > 0 && (
        <TrayCard className="mt-4" title="Also applies" meta={inherited.length} collapsible open={showInherited} onOpenChange={setShowInherited}>
          {inherited.map((i) => (
            <ArticleRow key={i.entry.id} entry={i.entry} kb={i.kb} host={host} context={i.group === "folder" ? folderName(i.folder_id) : "Vault"} />
          ))}
        </TrayCard>
      )}

      {newKind && (
        <NewArticleDialog
          scope={"entryId" in target ? "asset" : "folder"}
          entryId={"entryId" in target ? target.entryId : undefined}
          folderId={"folderId" in target ? target.folderId : undefined}
          initialKind={newKind}
          host={host}
          onClose={() => setNewKind(null)}
        />
      )}
    </div>
  );
}
