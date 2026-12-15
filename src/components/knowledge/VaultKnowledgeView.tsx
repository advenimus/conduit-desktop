import { useMemo, useState } from "react";
import { hasUnseenAgentEdit, isStale, readKb, type KbKind } from "../../lib/kb";
import { useEntryStore } from "../../stores/entryStore";
import { Button, EmptyState, PageHeader, SearchInput, SectionHeader, Select } from "../ui";
import ArticleRow from "./ArticleRow";
import { KNOWLEDGE_SESSION_ID } from "../../lib/dashboardSessions";
import NewArticleDialog from "./NewArticleDialog";
import { contentOf, KIND_META, type ArticleItem } from "./kbUi";
import { CONTENT_WIDTH, splitGrid } from "../dashboard/pageLayout";

type ScopeFilter = "all" | "asset" | "folder" | "vault";
type StateFilter = "all" | "review" | "stale" | "archived";
type AuthorFilter = "all" | "agent" | "user";

/** Every article in the vault: search, filters, and the queue of agent edits to review. */
export default function VaultKnowledgeView() {
  const entries = useEntryStore((s) => s.entries);
  const hiddenEntries = useEntryStore((s) => s.hiddenEntries);
  const folders = useEntryStore((s) => s.folders);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KbKind | "all">("all");
  const [scope, setScope] = useState<ScopeFilter>("all");
  const [author, setAuthor] = useState<AuthorFilter>("all");
  const [state, setState] = useState<StateFilter>("all");
  const [creating, setCreating] = useState(false);

  const articles: ArticleItem[] = useMemo(
    () => hiddenEntries.flatMap((entry) => {
      const kb = entry.entry_type === "document" ? readKb(entry.config) : null;
      return kb ? [{ entry, kb }] : [];
    }),
    [hiddenEntries],
  );
  const now = new Date().toISOString();
  const needsReview = articles.filter((a) => a.kb.status !== "archived" && a.kb.kind !== "changelog" && (hasUnseenAgentEdit(a.kb) || a.kb.status === "needs_review"));
  const showReview = needsReview.length > 0 && state === "all";

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = articles
    .filter((a) => (state === "archived" ? a.kb.status === "archived" : a.kb.status !== "archived"))
    .filter((a) => state !== "review" || needsReview.includes(a))
    .filter((a) => state !== "stale" || isStale(a.kb, a.entry.updated_at, now))
    .filter((a) => kind === "all" || a.kb.kind === kind)
    .filter((a) => scope === "all" || a.kb.scope === scope)
    .filter((a) => author === "all" || (a.kb.last_editor ?? a.kb.author).kind === author)
    .filter((a) => {
      if (terms.length === 0) return true;
      const hay = `${a.entry.name}\n${a.kb.summary}\n${a.entry.tags.join(" ")}\n${contentOf(a.entry)}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    })
    .sort((a, b) => (a.entry.updated_at < b.entry.updated_at ? 1 : -1));

  const contextOf = (a: ArticleItem) =>
    a.kb.scope === "asset"
      ? (entries.find((e) => e.id === a.entry.parent_entry_id)?.name ?? "Asset")
      : a.kb.scope === "folder"
        ? (folders.find((f) => f.id === a.entry.folder_id)?.name ?? "Folder")
        : "Vault";

  return (
    <div className="@container flex h-full flex-1 flex-col overflow-y-auto bg-editor [--row-surface:var(--c-editor)]" data-cv-knowledge-view="">
      <div className="border-b border-divider py-5">
        <PageHeader
          className={`${CONTENT_WIDTH} px-6`}
          title="Knowledge"
          meta={`${articles.length} ${articles.length === 1 ? "article" : "articles"} that agents and you keep about this vault`}
          actions={
            <Button icon="plus" onClick={() => setCreating(true)}>
              Vault playbook
            </Button>
          }
        />
      </div>

      <div className={`${CONTENT_WIDTH} ${splitGrid(showReview ? "sidebar" : null)} px-6 py-6`}>
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Search knowledge" aria-label="Search knowledge" wrapperClassName="max-w-xs flex-1" />
            <span className="w-40 shrink-0">
              <Select value={kind} onChange={(e) => setKind(e.target.value as KbKind | "all")} aria-label="Kind">
                <option value="all">All kinds</option>
                {(Object.keys(KIND_META) as KbKind[]).map((k) => (
                  <option key={k} value={k}>{KIND_META[k].label}</option>
                ))}
              </Select>
            </span>
            <span className="w-36 shrink-0">
              <Select value={scope} onChange={(e) => setScope(e.target.value as ScopeFilter)} aria-label="Where">
                <option value="all">Everywhere</option>
                <option value="asset">Assets</option>
                <option value="folder">Folders</option>
                <option value="vault">Vault</option>
              </Select>
            </span>
            <span className="w-36 shrink-0">
              <Select value={author} onChange={(e) => setAuthor(e.target.value as AuthorFilter)} aria-label="Edited by">
                <option value="all">Anyone</option>
                <option value="agent">Agents</option>
                <option value="user">You</option>
              </Select>
            </span>
            <span className="w-48 shrink-0">
              <Select value={state} onChange={(e) => setState(e.target.value as StateFilter)} aria-label="State">
                <option value="all">Active</option>
                <option value="review">Needs review</option>
                <option value="stale">Not checked in 90 days</option>
                <option value="archived">Archived</option>
              </Select>
            </span>
          </div>

          {listed.length === 0 ? (
            articles.length === 0 ? (
              <EmptyState icon="notes" title="No knowledge yet" description="Agents add articles as they work on your assets" />
            ) : (
              <EmptyState compact className="-mx-2" title="No articles match" />
            )
          ) : (
            <div className="-mx-2">
              {listed.map((a) => (
                <ArticleRow key={a.entry.id} entry={a.entry} kb={a.kb} context={contextOf(a)} host={KNOWLEDGE_SESSION_ID} />
              ))}
            </div>
          )}
        </div>

        {showReview && (
          <section className="mt-8 self-start @5xl:mt-0">
            <SectionHeader title={`Needs review (${needsReview.length})`} description="Agent edits you have not seen, and articles flagged as out of date" />
            <div className="-mx-2">
              {needsReview.slice(0, 8).map((a) => (
                <ArticleRow key={a.entry.id} entry={a.entry} kb={a.kb} context={contextOf(a)} host={KNOWLEDGE_SESSION_ID} />
              ))}
            </div>
            {needsReview.length > 8 && (
              <Button variant="link" size="sm" onClick={() => setState("review")}>
                Show all {needsReview.length}
              </Button>
            )}
          </section>
        )}
      </div>

      {creating && <NewArticleDialog scope="vault" initialKind="playbook" host={KNOWLEDGE_SESSION_ID} onClose={() => setCreating(false)} />}
    </div>
  );
}
