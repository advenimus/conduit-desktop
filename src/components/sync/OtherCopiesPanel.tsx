import { useCallback, useEffect, useState } from "react";
import { BusyState, Button, Card, EmptyState, IconSlot } from "@conduit/design-system";
import { syncApi } from "../../lib/sync-api";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { toast } from "../common/Toast";
import type { CopyAction, CopyClass, CopyInfo } from "../../types/sync";
import SyncDialogFrame, { DialogButton } from "./SyncDialogFrame";
import { LoadFailed } from "./RecentlyDeletedPanel";
import { copyAction } from "./prompt-actions";
import { plural } from "./sync-copy";

interface ClassSpec {
  readonly text: (c: CopyInfo) => string;
  readonly actions: readonly { readonly label: string; readonly action: CopyAction }[];
}

const CLASS_SPECS: Readonly<Record<CopyClass, ClassSpec>> = {
  "in-use-elsewhere": {
    text: () => "Another device syncs this copy.",
    actions: [{ label: "Merge them...", action: "merge" }, { label: "Keep separate", action: "separate" }],
  },
  "nothing-new": {
    text: () => "Nothing new. Everything in it is already in your vault.",
    actions: [{ label: "Move to Trash", action: "trash" }, { label: "Ignore", action: "ignore" }],
  },
  "safe-provider-copy": {
    text: () => "A cloud drive conflict copy. Its changes were merged.",
    actions: [{ label: "Move to Trash", action: "trash" }],
  },
  "needs-review": {
    text: (c) =>
      `${plural(c.changes, "change")} not in your vault${c.deletions > 0 ? `, including ${plural(c.deletions, "deletion")}` : ""}.`,
    actions: [{ label: "Review...", action: "review" }, { label: "Ignore this copy", action: "ignore" }],
  },
};

function CopyRow({ copy, onDone }: { copy: CopyInfo; onDone: () => void }) {
  const spec = CLASS_SPECS[copy.cls];
  const [busy, setBusy] = useState(false);
  const act = async (action: CopyAction) => {
    setBusy(true);
    await copyAction(copy, action);
    setBusy(false);
    onDone();
  };
  return (
    <div data-cv-copy-row="" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-3">
        <IconSlot icon="file" className="mt-0.5 shrink-0 text-ink-muted" />
        <div className="min-w-0 flex-1">
          <p data-cv-row-title="" className="truncate text-body font-medium text-ink" title={copy.path}>{copy.name}</p>
          <p data-cv-row-detail="" className="text-meta text-ink-muted wrap-break-word">{spec.text(copy)}</p>
        </div>
      </div>
      <div className="ml-auto flex shrink-0 gap-2">
        {spec.actions.map((a) => (
          <Button key={a.action} size="sm" disabled={busy} onClick={() => void act(a.action)}>
            {a.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Spec 5.8: other files of this vault in the same folder. Nothing moves without a click. */
export default function OtherCopiesPanel() {
  const [copies, setCopies] = useState<readonly CopyInfo[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const close = () => useSyncStore.getState().closeView();

  const load = useCallback(async (rescan: boolean) => {
    setLoadFailed(false);
    try {
      setCopies(await syncApi.listCopies(rescan));
    } catch (err) {
      console.error("[sync] Failed to list copies:", err);
      toast.error("Could not list copies", errorText(err, "Try again."));
      setCopies([]);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  return (
    <SyncDialogFrame
      icon="file"
      title="Other copies of this vault"
      width={600}
      onEscape={close}
      footer={
        <>
          <DialogButton icon="refresh" onClick={() => { setCopies(null); void load(true); }}>
            Scan again
          </DialogButton>
          <DialogButton variant="primary" onClick={close}>Done</DialogButton>
        </>
      }
    >
      {copies === null ? (
        <BusyState text="Looking for copies..." />
      ) : loadFailed ? (
        <LoadFailed what="the copies" onRetry={() => void load(true)} />
      ) : copies.length === 0 ? (
        <EmptyState icon="file" title="No other copies in this vault's folder" />
      ) : (
        <Card inset="none">
          <div className="divide-y divide-hairline">
            {copies.map((c) => <CopyRow key={c.path} copy={c} onDone={() => void load(false)} />)}
          </div>
        </Card>
      )}
    </SyncDialogFrame>
  );
}
