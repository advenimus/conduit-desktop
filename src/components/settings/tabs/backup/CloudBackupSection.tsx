import { useState } from "react";
import { useVaultStore } from "../../../../stores/vaultStore";
import type { CloudBackupNotice, CloudSyncState } from "../../../../stores/vaultStore";
import { cloudBackupNoticeText } from "./cloud-backup-notice";
import { toast } from "../../../common/Toast";
import BackupHistoryPanel from "../../../vault/BackupHistoryPanel";
import { Button, Callout, SettingsRow, Switch } from "@conduit/design-system";
import { planNote } from "../../../../lib/planCopy";
import PlanBadge from "../../PlanBadge";
import SeePlansLink from "../../../upgrade/SeePlansLink";
import { SettingsSheet } from "../../SettingsSection";

import { errorText } from "../../../../lib/errorText";
import { formatDateTime } from "../../../../lib/format";

function statusText(state: CloudSyncState): string {
  if (state.status === "synced" && state.lastSyncedAt) return `Last backup: ${formatDateTime(state.lastSyncedAt)}`;
  if (state.status === "syncing") return "Backing up...";
  if (state.status === "error") return `Error: ${state.error}`;
  return "No cloud backup yet";
}

/** S16, S17, S24: why the server refused the last upload. */
function NoticeLine({ notice }: { notice: CloudBackupNotice }) {
  return (
    <Callout plain tone="warning" size="sm" data-cv-cloud-backup-notice={notice.kind} actions={notice.kind === "plan" && <SeePlansLink />}>
      {cloudBackupNoticeText(notice)}
    </Callout>
  );
}

interface CloudBackupSectionProps {
  /** The vault picked at the top of Settings > Vaults. */
  vaultId: string;
  allowed: boolean;
  onOpenManager: () => void;
}

/** Settings > Backup > Cloud backup (signed in): the toggle, Upload now, delete and the history. */
export function CloudBackupSection({ vaultId, allowed, onOpenManager }: CloudBackupSectionProps) {
  const { cloudSyncState, enableCloudSync, disableCloudSync, syncNow, deleteCloudVault } = useVaultStore();
  const [syncing, setSyncing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const toggle = async () => {
    if (!allowed) return;
    setSyncing(true);
    try {
      if (cloudSyncState?.enabled) await disableCloudSync(vaultId);
      else await enableCloudSync(vaultId);
    } catch (err) {
      console.error("[backup] Failed to toggle cloud backup:", err);
      toast.error("Could not change cloud backup", errorText(err, "Try again."));
    } finally {
      setSyncing(false);
    }
  };

  const backUpNow = async () => {
    setSyncing(true);
    try {
      await syncNow(vaultId);
    } catch (err) {
      toast.error("Cloud backup failed", errorText(err, "Try again."));
    } finally {
      setSyncing(false);
    }
  };

  const deleteBackup = async () => {
    try {
      await deleteCloudVault(vaultId);
      await disableCloudSync(vaultId);
    } catch (err) {
      console.error("[backup] Failed to delete cloud backup:", err);
      toast.error("Could not delete the cloud backup", errorText(err, "Try again."));
    }
    setConfirmDelete(false);
  };

  const enabled = cloudSyncState?.enabled === true;
  const notice = cloudSyncState?.notice ?? null;
  // A refusal's notice replaces the error line; S17 rides next to a successful backup.
  const showStatus = !(notice !== null && cloudSyncState?.status === "error");

  const hint = allowed ? (
    "Encrypted before upload, so only you can read it."
  ) : (
    <>
      {planNote("Cloud backup")}
      {notice?.kind !== "plan" && (
        <>
          {" "}
          <SeePlansLink />
        </>
      )}
    </>
  );

  return (
    <SettingsSheet data-cv-cloud-backup-section="">
      <SettingsRow
        title="Cloud backup"
        badge={!allowed && <PlanBadge data-cv-cloud-backup-badge="" />}
        description={
          enabled && showStatus && cloudSyncState ? (
            <span className={cloudSyncState.status === "error" ? "text-danger" : "tabular-nums"}>{statusText(cloudSyncState)}</span>
          ) : (
            hint
          )
        }
        wide
        toggle={<Switch data-cv-toggle="" checked={enabled} disabled={syncing || !allowed} onChange={() => void toggle()} />}
      >
        {(notice !== null || enabled) && (
          <div className="space-y-3">
            {notice !== null && <NoticeLine notice={notice} />}
            {enabled && (
              <div className="flex items-center gap-2">
                <Button size="sm" loading={syncing} loadingLabel="Uploading..." onClick={() => void backUpNow()}>
                  Upload now
                </Button>
                {confirmDelete ? (
                  <>
                    <Button variant="danger" size="sm" onClick={() => void deleteBackup()}>
                      Delete
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button variant="ghost-danger" size="sm" onClick={() => setConfirmDelete(true)}>
                    Delete cloud backup
                  </Button>
                )}
              </div>
            )}
            {enabled && <BackupHistoryPanel onOpenManager={onOpenManager} />}
          </div>
        )}
      </SettingsRow>
    </SettingsSheet>
  );
}
