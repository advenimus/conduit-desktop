import { cx, IconSlot, ListRow } from "@conduit/design-system";
import { formatRelativeTime } from "../dashboard/relativeTime";
import { hasUnseenAgentEdit, isStale } from "../../lib/kb";
import { titleWhenCut } from "../../lib/cutTitle";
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
    <ListRow
      size="lg"
      leading={<IconSlot icon={kind.icon} className="text-ink-muted" />}
      onClick={() => void openArticle(entry.id, host, vaultId)}
      data-cv-kb-article={entry.id}
      detail={
        <>
          {kb.summary && (
            <span className="block truncate" onPointerEnter={titleWhenCut}>
              {kb.summary}
            </span>
          )}
          <span className={cx("block", kb.summary && "mt-0.5")}>
            {editorLabel(kb)} · <span className="tabular-nums">{formatRelativeTime(entry.updated_at)}</span>
            {kb.status === "needs_review" && <> · <span className="text-warning">needs review</span></>}
            {kb.verified_at && !stale && <> · <span className="text-success">verified</span></>}
            {stale && kb.kind !== "changelog" && <> · <span className="text-warning">not checked in 90 days</span></>}
          </span>
        </>
      }
    >
      {/* All in one box as wide as the row: the place may take two fifths of that, not of its own words. */}
      <span className="flex min-w-0 items-center gap-1">
        {context && (
          <span data-cv-kb-context="" className="flex max-w-2/5 shrink-0 text-meta font-normal text-ink-muted">
            <span className="truncate" onPointerEnter={titleWhenCut}>
              {context}
            </span>
            <span className="whitespace-pre"> ·</span>
          </span>
        )}
        <span className="truncate" data-cv-kb-title="" onPointerEnter={titleWhenCut}>
          {entry.name}
        </span>
        {kb.pinned && <IconSlot icon="pinFilled" size={12} className="ml-1 shrink-0 text-ink-muted" />}
        {unseen && (
          <span
            className="ml-1 size-2 shrink-0 rounded-full bg-info forced-colors:bg-[CanvasText]"
            title="Edited by an agent; not reviewed yet"
            aria-label="Not reviewed"
          />
        )}
      </span>
    </ListRow>
  );
}
