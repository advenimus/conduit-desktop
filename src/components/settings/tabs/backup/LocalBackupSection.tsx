import { useEffect, useState } from "react";
import { listen } from "../../../../lib/electron";
import { useVaultStore } from "../../../../stores/vaultStore";
import type { LocalBackupState } from "../../../../stores/vaultStore";
import { TrashIcon } from "@conduit/design-system/icons";
import { toast } from "../../../common/Toast";
import { Button, IconButton, SettingsRow, Switch, TextInput } from "@conduit/design-system";
import { formatFileSize } from "../../SettingsHelpers";
import { errorText } from "../../../../lib/errorText";
import { formatDateTime } from "../../../../lib/format";
import { titleWhenCut } from "../../../../lib/cutTitle";
import { SettingsSheet } from "../../SettingsSection";

function statusText(state: LocalBackupState): string {
  if (state.status === "backed-up" && state.lastBackedUpAt) return `Last backup: ${formatDateTime(state.lastBackedUpAt)}`;
  if (state.status === "backing-up") return "Backing up...";
  if (state.status === "error") return `Error: ${state.error}`;
  return "No backups yet";
}

/** Settings > Vaults > Backup > Local backup of one vault: the toggle, folder, retention, Backup Now and the file list. */
export function LocalBackupSection({ vaultId }: { vaultId: string }) {
  const {
    localBackupState, localBackups,
    setLocalBackupState, enableLocalBackup, disableLocalBackup,
    localBackupNow, deleteLocalBackup, updateLocalBackupSettings, selectLocalBackupFolder,
  } = useVaultStore();

  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState(30);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    if (localBackupState) {
      setFolder(localBackupState.backupPath);
      setRetentionDays(localBackupState.retentionDays);
    }
  }, [localBackupState]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<LocalBackupState>("local-backup:state-changed", (event) => {
      setLocalBackupState(event.payload);
    }).then((fn) => { unlisten = fn; });
    return () => { unlisten?.(); };
  }, [setLocalBackupState]);

  const toggle = async () => {
    setBusy(true);
    try {
      if (localBackupState?.enabled) {
        await disableLocalBackup(vaultId);
      } else {
        const chosen = folder || await selectLocalBackupFolder();
        if (!chosen) return;
        setFolder(chosen);
        await enableLocalBackup(chosen, vaultId);
      }
    } catch (err) {
      toast.error("Could not change local backup", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const changeFolder = async () => {
    const chosen = await selectLocalBackupFolder();
    if (!chosen) return;
    setBusy(true);
    try {
      await disableLocalBackup(vaultId);
      setFolder(chosen);
      await enableLocalBackup(chosen, vaultId);
    } catch (err) {
      toast.error("Could not change the backup folder", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const backupNow = async () => {
    setBusy(true);
    try {
      await localBackupNow(vaultId);
    } catch (err) {
      toast.error("Backup failed", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const deleteBackup = async (fullPath: string) => {
    try {
      await deleteLocalBackup(fullPath, vaultId);
    } catch (err) {
      toast.error("Could not delete the backup", errorText(err, "Try again."));
    }
    setConfirmDelete(null);
  };

  const enabled = localBackupState?.enabled === true;

  return (
    <SettingsSheet>
      <SettingsRow
        title="Local backup"
        description="Encrypted with your master password and saved to a folder you pick."
        toggle={<Switch data-cv-toggle="" checked={enabled} disabled={busy} onChange={() => void toggle()} />}
      />

      {localBackupState?.enabled && (
        <>
          <SettingsRow
            title="Folder"
            description={
              <span className="block truncate font-mono" onPointerEnter={titleWhenCut}>
                {localBackupState.backupPath ?? "Not set"}
              </span>
            }
            control={
              <Button size="sm" onClick={() => void changeFolder()}>
                Change...
              </Button>
            }
          />

          <SettingsRow
            title="Keep backups for"
            htmlFor="local-backup-retention"
            description="Older backups are deleted automatically."
            control={
              <>
                <span className="block w-20">
                  <TextInput
                    id="local-backup-retention"
                    type="number"
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Math.max(1, parseInt(e.target.value) || 30))}
                    onBlur={() => updateLocalBackupSettings({ retentionDays }, vaultId)}
                    min={1}
                  />
                </span>
                <span className="text-body text-ink-secondary">days</span>
              </>
            }
          />

          <SettingsRow
            title="Backups"
            description={<span className={localBackupState.status === "error" ? "text-danger" : "tabular-nums"}>{statusText(localBackupState)}</span>}
            wide
            control={
              <Button size="sm" loading={busy} loadingLabel="Working..." onClick={() => void backupNow()}>
                Back up now
              </Button>
            }
          >
            {localBackups.length > 0 && (
              // The scrollbar lies in the sheet's padding, so the rows end where every other row ends. It stops short of the round corner.
              <div className="mt-3 border-t border-hairline">
                <ul data-cv-backup-files="" aria-label={`Backup files (${localBackups.length})`} className="-mr-3 -mb-3 max-h-52 overflow-y-auto pr-1 [scrollbar-gutter:stable] [&::-webkit-scrollbar-track]:mb-1.5">
                  {localBackups.map((backup) => (
                    <li
                      key={backup.fullPath}
                      data-cv-backup-row=""
                      className="flex items-center gap-2 border-b border-hairline py-2 last:border-b-0 last:pb-3"
                    >
                      <div className="min-w-0 flex-1">
                        <span data-cv-backup-name="" className="block truncate text-body text-ink" onPointerEnter={titleWhenCut}>
                          {backup.name}
                        </span>
                        <span data-cv-backup-meta="" className="text-meta text-ink-muted tabular-nums">
                          {formatDateTime(backup.created_at)} - {formatFileSize(backup.size)}
                        </span>
                      </div>
                      {confirmDelete === backup.fullPath ? (
                        <div className="-mr-2 flex items-center gap-1">
                          <Button variant="danger" size="sm" onClick={() => void deleteBackup(backup.fullPath)}>
                            Delete
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <IconButton size="sm" className="-mr-1" icon={TrashIcon} tone="danger" label="Delete backup" onClick={() => setConfirmDelete(backup.fullPath)} />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </SettingsRow>
        </>
      )}
    </SettingsSheet>
  );
}
