import { useRef, useState } from "react";
import type { KbKind } from "../../lib/kb";
import { useEntryStore } from "../../stores/entryStore";
import MarkdownRenderer from "../markdown/MarkdownRenderer";
import { Button, Disclosure, EmptyState, IconSlot, Menu, MenuItem, Popover, SectionHeader } from "../ui";
import ArticleRow from "./ArticleRow";
import NewArticleDialog from "./NewArticleDialog";
import { contentOf, KIND_META, NEW_ARTICLE_KINDS, openArticle, withoutRepeatedTitle } from "./kbUi";
import { useKnowledge } from "./useKnowledge";
import { entryInfoSessionId, folderViewSessionId } from "../../lib/dashboardSessions";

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
  const ownGroup = "entryId" in target ? "asset" : "folder";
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
      <div className="mb-2 flex items-center justify-between">
        <span className="text-body text-ink-muted">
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
        <div className="mb-4" data-cv-kb-overview="">
          <button
            type="button"
            className="mb-1 flex items-center gap-2 rounded text-meta text-ink-secondary transition-colors duration-100 hover:text-ink"
            onClick={() => void openArticle(overview.entry.id, host)}
          >
            <IconSlot icon="pinFilled" size={12} className="text-ink-muted" />
            {overview.entry.name}
          </button>
          <MarkdownRenderer
            content={withoutRepeatedTitle(contentOf(overview.entry), [overview.entry.name, ...(pageName ? [pageName] : [])]).slice(0, OVERVIEW_PREVIEW_CHARS)}
          />
        </div>
      )}

      {byKind.map(({ kind, list }) => (
        <section key={kind} className="mb-3">
          <SectionHeader title={KIND_META[kind].plural} className="mb-1" />
          <div className="-mx-2">
            {list.map((i) => (
              <ArticleRow key={i.entry.id} entry={i.entry} kb={i.kb} host={host} />
            ))}
          </div>
        </section>
      ))}

      {own.length === 0 && !overview && <EmptyState compact flush title="Agents add what they learn here as they work" />}

      {inherited.length > 0 && (
        <Disclosure className="mt-3" flush label="Also applies" meta={inherited.length} open={showInherited} onOpenChange={setShowInherited}>
          <div className="-mx-2">
            {inherited.map((i) => (
              <ArticleRow key={i.entry.id} entry={i.entry} kb={i.kb} host={host} context={i.group === "folder" ? folderName(i.folder_id) : "Vault"} />
            ))}
          </div>
        </Disclosure>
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
