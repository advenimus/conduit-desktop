import { useState, useEffect } from "react";
import { toast } from "../common/Toast";
import { useAuthStore } from "../../stores/authStore";
import { useTeamStore } from "../../stores/teamStore";
import { getPasswordHistoryLimit } from "../../lib/tier";
import type { PasswordHistoryEntry } from "../../types/entry";
import SeePlansLink from "../upgrade/SeePlansLink";
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, EmptyState, IconButton, Spinner } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";
import { errorText } from "../../lib/errorText";
import { vaultInvoke } from "../../lib/vaultInvoke";
import { useVaultStore } from "../../stores/vaultStore";
import { copyInMain } from "../../lib/entryLogin";
import ConfirmDialog from "../common/ConfirmDialog";
import { formatDateTime } from "../../lib/format";

interface PasswordHistoryDialogProps {
  entryId: string;
  entryName: string;
  onClose: () => void;
}

export default function PasswordHistoryDialog({ entryId, entryName, onClose }: PasswordHistoryDialogProps) {
  const [history, setHistory] = useState<PasswordHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState<PasswordHistoryEntry | null>(null);
  const { profile, authMode } = useAuthStore();
  const { myVaultRole } = useTeamStore();
  const vaultType = useVaultStore((s) => s.vaultType);

  const limit = getPasswordHistoryLimit(profile, authMode);

  const loadHistory = async () => {
    setLoading(true);
    try {
      const entries = await vaultInvoke<PasswordHistoryEntry[]>("password_history_list", {
        entry_id: entryId,
        limit,
      });
      setHistory(entries);
    } catch (err) {
      toast.error(errorText(err, "Failed to load password history"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, [entryId]);

  const handleDelete = async (historyId: string) => {
    try {
      await vaultInvoke("password_history_delete", { id: historyId });
      setHistory((prev) => prev.filter((h) => h.id !== historyId));
      toast.success("History entry deleted");
    } catch (err) {
      toast.error(errorText(err, "Failed to delete history entry"));
    }
  };

  // Old passwords are copied and restored by the main process; the window never receives them.
  const handleRestore = async (historyId: string) => {
    try {
      await vaultInvoke("password_history_restore", { id: historyId });
      toast.success("Password restored");
      await loadHistory();
    } catch (err) {
      toast.error(errorText(err, "Couldn't restore the password"));
    }
  };

  const canDelete = vaultType === "personal" || myVaultRole === "admin";
  const isFreeTier = limit > 0 && limit !== -1;

  return (
    <Dialog
      open
      title="Password history"
      description={
        <span className="block truncate" onPointerEnter={titleWhenCut}>
          {entryName}
        </span>
      }
      width={520}
      closeOnEscape={false}
      onClose={onClose}
      layout="custom"
    >
      <DialogHeader />
      <div className="mt-1 flex min-h-0 flex-1 flex-col border-y border-hairline">
        <DialogBody divided>
          {loading && (
            <div className="flex items-center justify-center py-12">
              <Spinner size={24} className="text-ink-muted" />
            </div>
          )}

          {!loading && history.length === 0 && <EmptyState icon="history" title="No password changes yet" />}

          {!loading && history.length > 0 && (
            <div className="divide-y divide-hairline">
              {history.map((entry) => (
                <div key={entry.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink tabular-nums">{formatDateTime(entry.changed_at)}</p>
                    <div className="flex flex-wrap items-baseline gap-x-4 text-meta">
                      {entry.username && (
                        <span className="flex min-w-0 items-baseline gap-1.5">
                          <span className="shrink-0 text-ink-muted">Username</span>
                          <span className="truncate font-mono text-ink-secondary" onPointerEnter={titleWhenCut}>
                            {entry.username}
                          </span>
                        </span>
                      )}
                      {entry.has_password && (
                        <span className="flex shrink-0 items-baseline gap-1.5">
                          <span className="text-ink-muted">Password</span>
                          <span className="font-mono text-ink-secondary">{"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"}</span>
                        </span>
                      )}
                    </div>
                    {entry.changed_by && <div className="text-meta text-ink-muted wrap-anywhere">Changed by {entry.changed_by}</div>}
                  </div>
                  <div className="-mr-1 flex shrink-0 items-center gap-0.5">
                    {entry.has_password && (
                      <>
                        <IconButton size="sm" icon="copy" label="Copy password" onClick={() => void copyInMain("password_history_copy", { id: entry.id }, "Password")} />
                        <IconButton size="sm" icon="restore" label="Restore this password" onClick={() => setRestoring(entry)} />
                      </>
                    )}
                    {canDelete && (
                      <IconButton size="sm" icon="trash" tone="danger" label="Delete history entry" onClick={() => handleDelete(entry.id)} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogBody>
      </div>
      <DialogFooter divided>
        {isFreeTier && (
          <p className="mr-auto self-center text-meta text-ink-muted">
            Free plan shows {limit} most recent changes. <SeePlansLink />
          </p>
        )}
        <Button variant="primary" onClick={onClose}>Done</Button>
      </DialogFooter>
      {restoring && (
        <ConfirmDialog
          title="Restore this password?"
          message={`The password from ${formatDateTime(restoring.changed_at)} becomes the current password. The current one is kept in this history.`}
          confirmLabel="Restore"
          onCancel={() => setRestoring(null)}
          onConfirm={() => {
            const id = restoring.id;
            setRestoring(null);
            void handleRestore(id);
          }}
        />
      )}
    </Dialog>
  );
}
