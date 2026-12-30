import { useState } from "react";
import { readHistory, type KbRevision } from "../../lib/kb";
import type { EntryMeta } from "../../types/entry";
import { formatRelativeTime } from "../dashboard/relativeTime";
import { toast } from "../common/Toast";
import { Button, Dialog, ListRow } from "@conduit/design-system";
import DiffView from "./DiffView";
import { contentOf } from "./kbUi";
import { kbCall } from "./kbActions";
import { titleWhenCut } from "../../lib/cutTitle";

const who = (r: KbRevision) => (r.author.kind === "agent" ? (r.author.name ?? "An AI agent") : r.author.device === "ios" ? "You (iPhone)" : "You");

/** Every kept revision of an article; pick one to compare with the current text and restore it. */
export default function ArticleHistoryDialog({ entry, onClose }: { entry: EntryMeta; onClose: () => void }) {
  const history = readHistory(entry.config as Record<string, unknown>).slice().reverse();
  const current = contentOf(entry);
  const [selected, setSelected] = useState<KbRevision | null>(history[1] ?? history[0] ?? null);
  const [busy, setBusy] = useState(false);

  const restore = async () => {
    if (!selected) return;
    setBusy(true);
    const ok = await kbCall("kb_restore", { id: entry.id, at: selected.at }, "Couldn't restore that version");
    setBusy(false);
    if (ok) {
      toast.success("Version restored");
      onClose();
    }
  };

  return (
    <Dialog
      open
      title={`History of ${entry.name}`}
      icon="history"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => void restore()} disabled={!selected || selected.content === current} loading={busy}>
            Restore this version
          </Button>
        </>
      }
    >
      <div className="flex min-h-80 gap-4">
        <ul className="w-56 shrink-0 space-y-0.5 overflow-y-auto">
          {history.map((r, i) => (
            <li key={r.at}>
              <ListRow
                selected={selected?.at === r.at}
                onClick={() => setSelected(r)}
                description={<span className="tabular-nums">{formatRelativeTime(r.at)}</span>}
                detail={
                  r.reason && (
                    <span className="block truncate" onPointerEnter={titleWhenCut}>
                      {r.reason}
                    </span>
                  )
                }
              >
                {who(r)}
                {i === 0 ? " · current" : ""}
              </ListRow>
            </li>
          ))}
        </ul>
        {/* Level with the first version's name. */}
        <div className="min-w-0 flex-1 pt-1.5">
          {selected ? (
            <>
              <p className="mb-2 text-meta text-ink-muted">Changes from this version to the current text</p>
              <DiffView before={selected.content} after={current} />
            </>
          ) : (
            <p className="text-body text-ink-muted">No history yet</p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
