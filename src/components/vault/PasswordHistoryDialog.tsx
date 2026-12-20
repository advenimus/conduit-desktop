import { useState, useEffect } from "react";
import { toast } from "../common/Toast";
import { useAuthStore } from "../../stores/authStore";
import { useTeamStore } from "../../stores/teamStore";
import { getPasswordHistoryLimit } from "../../lib/tier";
import type { PasswordHistoryEntry } from "../../types/entry";
import SeePlansLink from "../upgrade/SeePlansLink";
import { Button, Dialog, EmptyState, IconButton, Spinner } from "../ui";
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

  const footer = (
    <>
      {isFreeTier && (
        <p className="mr-auto self-center text-meta text-ink-muted">
          Free plan shows {limit} most recent changes. <SeePlansLink />
        </p>
      )}
      <Button variant="primary" onClick={onClose}>Done</Button>
    </>
  );

  return (
    <Dialog
      open
      title="Password history"
      description={<span className="block truncate">{entryName}</span>}
      width={520}
      style={{ maxHeight: 600 }}
      closeOnEscape={false}
      onClose={onClose}
      footer={footer}
    >
      {loading && (
        <div className="flex items-center justify-center py-12">
          <Spinner size={24} className="text-ink-muted" />
        </div>
      )}

      {!loading && history.length === 0 && (
        <EmptyState icon="history" title="No password changes yet" />
      )}

      {!loading && history.length > 0 && (
        <div className="divide-y divide-divider">
          {history.map((entry) => {
            return (
              <div key={entry.id} className="py-2">
                <div className="flex items-center justify-between">
                  <span className="text-meta text-ink-muted">{formatDateTime(entry.changed_at)}</span>
                  <div className="flex items-center gap-0.5">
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

                {entry.username && (
                  <div className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-ink-muted">Username</span>
                    <span className="truncate font-mono text-ink">{entry.username}</span>
                  </div>
                )}

                {entry.has_password && (
                  <div className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-ink-muted">Password</span>
                    <span className="font-mono text-ink">{"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"}</span>
                  </div>
                )}

                {entry.changed_by && <div className="text-meta text-ink-muted">Changed by {entry.changed_by}</div>}
              </div>
            );
          })}
        </div>
      )}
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
