import { useEffect, useState } from "react";
import { syncApi } from "../../lib/sync-api";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { rowKeyString } from "../../stores/sync-reducers";
import { toast } from "../common/Toast";
import type { CandidatePreview, CandidatePreviewField, CandidatePreviewRow, SyncRowKey, SyncValueDto } from "../../types/sync";
import SyncDialogFrame, { DialogButton } from "./SyncDialogFrame";
import { BusyState, Checkbox, cx } from "@conduit/design-system";
import { formatValue, isCodeReg, MASKED_VALUE } from "./conflict-logic";
import { plural } from "./sync-copy";
import { confirmSideFilesAfterReview } from "./side-files-actions";
import TitledList, { NameRow } from "./TitledList";

const MAX_LISTED = 8;

function RowList({ title, rows }: { title: string; rows: readonly CandidatePreviewRow[] }) {
  if (rows.length === 0) return null;
  return (
    <TitledList title={`${title} (${rows.length})`}>
      {rows.slice(0, MAX_LISTED).map((r) => <NameRow key={rowKeyString(r.row)}>{r.title}</NameRow>)}
      {rows.length > MAX_LISTED && <p className="px-2 py-1.5 text-meta text-ink-muted">and {rows.length - MAX_LISTED} more</p>}
    </TitledList>
  );
}

function PreviewValue({ field, value }: { field: CandidatePreviewField; value: SyncValueDto }) {
  return <span className={cx("text-ink", isCodeReg(field.key) && "font-mono")}>{field.masked ? MASKED_VALUE : formatValue(value)}</span>;
}

function ChangedFields({ preview }: { preview: CandidatePreview }) {
  if (preview.changedFields.length === 0) return null;
  return (
    <TitledList title={`Different values (${preview.changedFields.length})`}>
      <div className="divide-y divide-hairline">
        {preview.changedFields.slice(0, 50).map((f) => (
          <div key={`${rowKeyString(f.key)}:${f.key.reg}`} className="px-2 py-2 text-body text-ink-muted wrap-break-word">
            <span className="font-medium text-ink">{f.rowTitle}</span> {f.label}: <PreviewValue field={f} value={f.current} /> in the vault, <PreviewValue field={f} value={f.incoming} /> in the copy
          </div>
        ))}
      </div>
    </TitledList>
  );
}

/**
 * A replica copy's own edits and deletes apply on [Merge] like the shared file's (4.3); only a
 * change your vault also made becomes a review item. A synthetic copy's differences all do.
 */
function introText(kind: CandidatePreview["kind"]): string {
  return kind === "replica"
    ? "Merging applies the changes in this copy. Where your vault changed the same item since, you review both versions."
    : "Merging keeps both sides. Values that differ become changes you review, so nothing is lost.";
}

interface CandidateMergeDialogProps {
  candidateId: string;
  confirmSideFilesAfter: boolean;
}

/** 4.9 candidate preview: merge a copy's changes into the vault; differences become conflicts to review. */
export default function CandidateMergeDialog({ candidateId, confirmSideFilesAfter }: CandidateMergeDialogProps) {
  const [preview, setPreview] = useState<CandidatePreview | null>(null);
  const [deleteMissing, setDeleteMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => useSyncStore.getState().closeView();

  useEffect(() => {
    syncApi.candidatePreview(candidateId).then(setPreview).catch((err) => {
      toast.error("Could not open the copy", errorText(err, "Try again."));
      close();
    });
  }, [candidateId]);

  const finish = async (action: () => Promise<{ title: string; message?: string }>) => {
    setBusy(true);
    try {
      const done = await action();
      close();
      if (confirmSideFilesAfter) await confirmSideFilesAfterReview();
      toast.success(done.title, done.message);
    } catch (err) {
      toast.error("Could not finish", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const merge = () =>
    finish(async () => {
      const rows: SyncRowKey[] = deleteMissing && preview ? preview.missingFromCopy.map((r) => r.row) : [];
      const res = await syncApi.candidateApply(candidateId, rows);
      await useSyncStore.getState().refresh();
      return res.conflictCount > 0 ? { title: "Merged", message: `${plural(res.conflictCount, "change")} to review.` } : { title: "Merged" };
    });
  const discard = () => finish(async () => {
    await syncApi.candidateDiscard(candidateId);
    return { title: "Copy set aside", message: "Nothing was merged." };
  });

  return (
    <SyncDialogFrame
      icon="fileImport"
      title={preview ? `Merge '${preview.label}'?` : "Merge a copy"}
      width={560}
      onEscape={close}
      footer={
        <>
          <DialogButton onClick={close} disabled={busy}>Later</DialogButton>
          <DialogButton onClick={() => void discard()} disabled={busy || !preview}>Don't merge</DialogButton>
          <DialogButton variant="primary" onClick={() => void merge()} disabled={busy || !preview}>Merge</DialogButton>
        </>
      }
    >
      {!preview ? (
        <BusyState text="Comparing..." />
      ) : (
        <>
          <p>{introText(preview.kind)}</p>
          <ChangedFields preview={preview} />
          <RowList title="Only in this copy (they will be added)" rows={preview.onlyInCopy} />
          <RowList title="Deleted in this copy (merging deletes them unless your vault changed them since)" rows={preview.deletions} />
          <RowList title="Missing from this copy" rows={preview.missingFromCopy} />
          {preview.missingFromCopy.length > 0 && (
            <Checkbox checked={deleteMissing} onChange={setDeleteMissing}>
              Delete the missing items from the vault too
            </Checkbox>
          )}
        </>
      )}
    </SyncDialogFrame>
  );
}
