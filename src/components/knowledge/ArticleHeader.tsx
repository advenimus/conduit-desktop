import { useRef, useState } from "react";
import { hasUnseenAgentEdit, isStale, type KbKind, type KbMeta } from "../../lib/kb";
import { useEntryStore } from "../../stores/entryStore";
import type { EntryMeta } from "../../types/entry";
import ConfirmDialog from "../common/ConfirmDialog";
import { toast } from "../common/Toast";
import { formatRelativeTime, formatRelativeTimeInSentence } from "../dashboard/relativeTime";
import { Banner, Button, cx, IconButton, Menu, MenuHeader, MenuItem, MenuSeparator, Popover } from "@conduit/design-system";
import ArticleHistoryDialog from "./ArticleHistoryDialog";
import ReviewChangesDialog from "./ReviewChangesDialog";
import { editorLabel, KIND_META } from "./kbUi";
import { kbCall } from "./kbActions";
import { useSessionStore } from "../../stores/sessionStore";
import { useArticleTabsStore } from "../../stores/articleTabsStore";
import { PAGE_X } from "../dashboard/pageLayout";

/** The strip above a knowledge article: where it belongs, its kind, verification, history and review. */
export default function ArticleHeader({ entry, kb, vaultId }: { entry: EntryMeta; kb: KbMeta; vaultId: string | null }) {
  const owner = useEntryStore((s) => (entry.parent_entry_id ? s.entries.find((e) => e.id === entry.parent_entry_id) : undefined));
  const folder = useEntryStore((s) => (entry.folder_id ? s.folders.find((f) => f.id === entry.folder_id) : undefined));
  const [dialog, setDialog] = useState<"history" | "review" | "delete" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);

  const where = kb.scope === "asset" ? (owner?.name ?? "Asset") : kb.scope === "folder" ? (folder?.name ?? "Folder") : "Vault";
  const unseen = hasUnseenAgentEdit(kb);
  const stale = isStale(kb, entry.updated_at, new Date().toISOString());
  const update = (changes: Record<string, unknown>, failure: string) => kbCall("kb_update", { id: entry.id, ...changes }, failure);

  const remove = async () => {
    setDialog(null);
    if ((await kbCall("kb_delete", { id: entry.id }, "Couldn't delete the article")) !== null) {
      useSessionStore.getState().removeSession(entry.id);
      useArticleTabsStore.getState().closeEverywhere({ vaultId, articleId: entry.id });
      toast.success("Article deleted");
    }
  };

  return (
    <>
      <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline pb-2.75 text-meta", PAGE_X)} data-cv-kb-header={entry.id}>
        <span className="min-w-0 flex-auto wrap-break-word text-ink-muted" data-cv-kb-meta="">
          {where} › Knowledge · {(KIND_META[kb.kind] ?? KIND_META.facts).label} · {editorLabel(kb)} ·{" "}
          <span className="tabular-nums">{formatRelativeTime(entry.updated_at)}</span>
        </span>
        {/* One group: in a narrow pane all of it goes under the line. */}
        <div className="flex min-h-control-sm shrink-0 items-center gap-2">
          {kb.verified_at && !stale ? (
            <span className="text-success" title={kb.verify_note ?? undefined}>Verified {formatRelativeTimeInSentence(kb.verified_at)}</span>
          ) : (
            <Button size="sm" icon="circleCheck" onClick={() => void kbCall("kb_verify", { id: entry.id, still_true: true }, "Couldn't mark it verified")}>
              Mark verified
            </Button>
          )}
          <IconButton
            size="sm"
            icon={kb.pinned ? "pinFilled" : "pin"}
            label={kb.pinned ? "Unpin" : "Pin to the top"}
            onClick={() => void update({ pinned: !kb.pinned }, "Couldn't pin the article")}
          />
          <IconButton size="sm" icon="history" label="History" onClick={() => setDialog("history")} />
          <span ref={menuRef}>
            <IconButton size="sm" icon="ellipsis" label="More" className="-mr-1" onClick={() => setMenuOpen((o) => !o)} />
          </span>
        </div>
        <Popover anchorRef={menuRef} open={menuOpen} onClose={() => setMenuOpen(false)} placement="bottom-end" padding={false}>
          <Menu onClose={() => setMenuOpen(false)}>
            <MenuHeader>Kind</MenuHeader>
            {(Object.keys(KIND_META) as KbKind[]).map((k) => (
              <MenuItem
                key={k}
                role="menuitemradio"
                checked={kb.kind === k}
                icon={KIND_META[k].icon}
                onSelect={() => {
                  if (k !== kb.kind) void update({ kind: k }, "Couldn't change the kind");
                }}
              >
                {KIND_META[k].label}
              </MenuItem>
            ))}
            <MenuSeparator />
            {kb.status === "archived" ? (
              <MenuItem icon="restore" onSelect={() => void update({ status: "active" }, "Couldn't restore the article")}>Unarchive</MenuItem>
            ) : (
              <MenuItem icon="folder" onSelect={() => void update({ status: "archived" }, "Couldn't archive the article")}>Archive</MenuItem>
            )}
            {kb.status !== "needs_review" && (
              <MenuItem icon="alertTriangle" onSelect={() => void kbCall("kb_verify", { id: entry.id, still_true: false }, "Couldn't flag the article")}>Flag as needs review</MenuItem>
            )}
            <MenuItem icon="trash" danger onSelect={() => setDialog("delete")}>Delete</MenuItem>
          </Menu>
        </Popover>
      </div>

      {unseen && (
        <Banner tone="info" inset="page" actions={[{ label: "Review", onClick: () => setDialog("review"), primary: true }]}>
          {editorLabel(kb)} edited this {formatRelativeTimeInSentence(kb.last_editor!.at)}. Review what changed?
        </Banner>
      )}
      {kb.status === "needs_review" && !unseen && (
        <Banner tone="warn" inset="page" actions={[{ label: "It's correct", onClick: () => void kbCall("kb_verify", { id: entry.id, still_true: true }, "Couldn't mark it verified") }]}>
          Someone flagged this article as possibly out of date{kb.verify_note ? `: ${kb.verify_note}` : "."}
        </Banner>
      )}
      {kb.status === "archived" && (
        <Banner tone="lock" icon="folder" inset="page" actions={[{ label: "Unarchive", onClick: () => void update({ status: "active" }, "Couldn't restore the article") }]}>
          This article is archived. Agents and lists leave it out.
        </Banner>
      )}

      {dialog === "history" && <ArticleHistoryDialog entry={entry} onClose={() => setDialog(null)} />}
      {dialog === "review" && <ReviewChangesDialog entry={entry} kb={kb} onClose={() => setDialog(null)} />}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete this article?"
          message="The article, its history and the secrets it holds are deleted. This cannot be undone. Archive it instead to keep it out of the way."
          confirmLabel="Delete"
          variant="danger"
          onCancel={() => setDialog(null)}
          onConfirm={() => void remove()}
        />
      )}
    </>
  );
}
