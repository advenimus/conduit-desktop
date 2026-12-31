import { useId, useMemo, useState } from "react";
import { isStale, needsReview, readKb, type KbKind } from "../../lib/kb";
import { useEntryStore } from "../../stores/entryStore";
import { Button, Card, cx, EmptyState, PageHeader, SearchInput, SectionHeader, Select, Tray, TrayCard, TraySheet } from "@conduit/design-system";
import ArticleRow from "./ArticleRow";
import { KNOWLEDGE_SESSION_ID } from "../../lib/dashboardSessions";
import NewArticleDialog from "./NewArticleDialog";
import { contentOf, KIND_META, type ArticleItem } from "./kbUi";
import { LIST_WIDTH, PAGE_X } from "../dashboard/pageLayout";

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
  const reviewTitleId = useId();

  const articles: ArticleItem[] = useMemo(
    () => hiddenEntries.flatMap((entry) => {
      const kb = entry.entry_type === "document" ? readKb(entry.config) : null;
      return kb ? [{ entry, kb }] : [];
    }),
    [hiddenEntries],
  );
  const now = new Date().toISOString();
  const reviewQueue = articles.filter((a) => needsReview(a.kb));

  const clearFilters = () => {
    setQuery("");
    setKind("all");
    setScope("all");
    setAuthor("all");
    setState("all");
  };

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = articles
    .filter((a) => (state === "archived" ? a.kb.status === "archived" : a.kb.status !== "archived"))
    .filter((a) => state !== "review" || reviewQueue.includes(a))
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
  // Active leads with what needs attention; each article is listed once.
  const reviewFirst = state === "all" ? listed.filter((a) => reviewQueue.includes(a)) : [];
  const others = listed.filter((a) => !reviewFirst.includes(a));

  const contextOf = (a: ArticleItem) =>
    a.kb.scope === "asset"
      ? (entries.find((e) => e.id === a.entry.parent_entry_id)?.name ?? "Asset")
      : a.kb.scope === "folder"
        ? (folders.find((f) => f.id === a.entry.folder_id)?.name ?? "Folder")
        : "Vault";

  const rowsOf = (list: ArticleItem[]) => (
    <>
      {list.map((a) => (
        <ArticleRow key={a.entry.id} entry={a.entry} kb={a.kb} context={contextOf(a)} host={KNOWLEDGE_SESSION_ID} />
      ))}
    </>
  );

  return (
    <div className="@container flex h-full flex-1 flex-col overflow-y-auto bg-sheet" data-cv-knowledge-view="">
      <div className="shrink-0 border-b border-hairline py-5">
        <PageHeader
          className={cx(LIST_WIDTH, PAGE_X)}
          title="Knowledge"
          meta={`${articles.length} ${articles.length === 1 ? "article" : "articles"} that agents and you keep about this vault`}
          actions={
            <Button icon="plus" onClick={() => setCreating(true)}>
              Vault playbook
            </Button>
          }
        />
      </div>

      <div className={cx(LIST_WIDTH, PAGE_X, "py-5")}>
        <div className="mb-4 grid grid-cols-2 gap-2 @lg:grid-cols-4 @3xl:grid-cols-[minmax(0,1fr)_8.75rem_7.5rem_6.5rem_8.75rem]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search knowledge" aria-label="Search knowledge" wrapperClassName="col-span-2 @lg:col-span-4 @3xl:col-span-1" />
          <Select value={kind} onChange={(e) => setKind(e.target.value as KbKind | "all")} aria-label="Kind">
            <option value="all">All kinds</option>
            {(Object.keys(KIND_META) as KbKind[]).map((k) => (
              <option key={k} value={k}>{KIND_META[k].label}</option>
            ))}
          </Select>
          <Select value={scope} onChange={(e) => setScope(e.target.value as ScopeFilter)} aria-label="Where">
            <option value="all">Everywhere</option>
            <option value="asset">Assets</option>
            <option value="folder">Folders</option>
            <option value="vault">Vault</option>
          </Select>
          <Select value={author} onChange={(e) => setAuthor(e.target.value as AuthorFilter)} aria-label="Edited by">
            <option value="all">Anyone</option>
            <option value="agent">Agents</option>
            <option value="user">You</option>
          </Select>
          <Select value={state} onChange={(e) => setState(e.target.value as StateFilter)} aria-label="State">
            <option value="all">Active</option>
            <option value="review">Needs review</option>
            <option value="stale">Due for a check</option>
            <option value="archived">Archived</option>
          </Select>
        </div>

        {listed.length === 0 ? (
          articles.length === 0 ? (
            <EmptyState icon="notes" title="No knowledge yet" description="Agents add articles as they work on your assets" />
          ) : (
            <EmptyState icon="search" title="No articles match these filters" action={<Button onClick={clearFilters}>Clear filters</Button>} />
          )
        ) : reviewFirst.length > 0 ? (
          <div className="space-y-6">
            <section aria-labelledby={reviewTitleId} data-cv-knowledge-review="">
              <Tray>
                <SectionHeader
                  on="tray"
                  titleId={reviewTitleId}
                  title={`Needs review (${reviewFirst.length})`}
                  description="Agent edits you have not seen, and articles flagged as out of date"
                />
                <TraySheet>{rowsOf(reviewFirst)}</TraySheet>
              </Tray>
            </section>
            {others.length > 0 && <TrayCard title="Everything else">{rowsOf(others)}</TrayCard>}
          </div>
        ) : (
          <Card inset="rows">{rowsOf(others)}</Card>
        )}
      </div>

      {creating && <NewArticleDialog scope="vault" initialKind="playbook" host={KNOWLEDGE_SESSION_ID} onClose={() => setCreating(false)} />}
    </div>
  );
}
