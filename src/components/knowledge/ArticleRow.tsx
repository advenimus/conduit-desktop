import { IconSlot } from "../ui";
import { formatRelativeTime } from "../dashboard/relativeTime";
import { hasUnseenAgentEdit, isStale } from "../../lib/kb";
import { editorLabel, KIND_META, openArticle, type ArticleItem } from "./kbUi";

interface ArticleRowProps extends ArticleItem {
  /** Shown before the title, e.g. the folder an inherited article comes from. */
  context?: string | null;
  /** The dashboard tab to open the article in; its owner's tab when left out. */
  host?: string;
  /** The article's vault, for lists that cover several; the vault in front when left out. */
  vaultId?: string;
}

/** One article in a Knowledge list: kind, title, summary, who edited it when, and its state. */
export default function ArticleRow({ entry, kb, context, host, vaultId }: ArticleRowProps) {
  // A change log changes every time something is logged; it is not something to review.
  const unseen = kb.kind !== "changelog" && hasUnseenAgentEdit(kb);
  const stale = isStale(kb, entry.updated_at, new Date().toISOString());
  const kind = KIND_META[kb.kind] ?? KIND_META.facts;
  return (
    <button
      type="button"
      onClick={() => void openArticle(entry.id, host, vaultId)}
      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors duration-100 hover:bg-hover"
      data-cv-kb-article={entry.id}
    >
      <IconSlot icon={kind.icon} className="mt-0.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {context && <span className="shrink-0 text-meta text-ink-muted">{context} ·</span>}
          <span className="truncate text-body text-ink">{entry.name}</span>
          {kb.pinned && <IconSlot icon="pinFilled" size={12} className="shrink-0 text-ink-muted" />}
          {unseen && <span className="size-2 shrink-0 rounded-full bg-info" title="Edited by an agent; not reviewed yet" aria-label="Not reviewed" />}
        </span>
        {kb.summary && <span className="block truncate text-meta text-ink-muted">{kb.summary}</span>}
        <span className="block text-meta text-ink-muted">
          {editorLabel(kb)} · {formatRelativeTime(entry.updated_at)}
          {kb.status === "needs_review" && <span className="text-warning"> · needs review</span>}
          {kb.verified_at && !stale && <span className="text-success"> · verified</span>}
          {stale && kb.kind !== "changelog" && <span className="text-warning"> · not checked in 90 days</span>}
        </span>
      </span>
    </button>
  );
}
