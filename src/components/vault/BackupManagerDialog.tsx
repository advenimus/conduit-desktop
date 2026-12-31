import { useEffect, useMemo, useState } from "react";
import { useVaultStore, type CloudBackupEntry } from "../../stores/vaultStore";
import { useAuthStore } from "../../stores/authStore";
import { BusyState, Tag, Button, Dialog, DialogFooter, DialogHeader, EmptyState, ListRow, TextInput, TrayCard } from "@conduit/design-system";
import { errorText } from "../../lib/errorText";
import { titleWhenCut } from "../../lib/cutTitle";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDateLabel(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (target.getTime() === today.getTime()) return "Today";
  if (target.getTime() === yesterday.getTime()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

interface VaultGroup {
  vaultId: string;
  vaultName: string;
  backups: CloudBackupEntry[];
}

interface DateGroup {
  label: string;
  backups: CloudBackupEntry[];
}

interface Props {
  onClose: () => void;
}

/** When a backup was saved and how big it is, in the same two columns in every row. */
function BackupFacts({ backup }: { backup: CloudBackupEntry }) {
  return (
    <>
      <span className="w-20 shrink-0 text-ink tabular-nums">{formatTime(backup.created_at)}</span>
      <span className="min-w-0 flex-1 truncate text-meta text-ink-muted tabular-nums">{backup.size > 0 && formatBytes(backup.size)}</span>
    </>
  );
}

export default function BackupManagerDialog({ onClose }: Props) {
  const {
    cloudBackups,
    cloudBackupRetentionDays,
    loadingBackups,
    listCloudBackups,
    getCloudBackupRetention,
    restoreFromBackup,
    currentVaultPath,
  } = useVaultStore();
  const profile = useAuthStore((s) => s.profile);

  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(null);
  const [restorePath, setRestorePath] = useState<string | null>(null);
  const [restoreVaultName, setRestoreVaultName] = useState<string | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  useEffect(() => {
    listCloudBackups();
    getCloudBackupRetention();
  }, [listCloudBackups, getCloudBackupRetention]);

  // Derive current vault name from path
  const currentVaultName = useMemo(() => {
    if (!currentVaultPath) return null;
    const filename = currentVaultPath.split(/[/\\]/).pop() ?? "Vault";
    return filename.replace(".conduit", "") || "Vault";
  }, [currentVaultPath]);

  // Group backups by vault, current vault first
  const vaultGroups = useMemo((): VaultGroup[] => {
    const groupMap = new Map<string, VaultGroup>();

    for (const backup of cloudBackups) {
      const key = backup.vaultId;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          vaultId: backup.vaultId,
          vaultName: backup.vaultName,
          backups: [],
        });
      }
      groupMap.get(key)!.backups.push(backup);
    }

    const groups = Array.from(groupMap.values());

    groups.sort((a, b) => {
      const aIsCurrent = a.vaultName === currentVaultName;
      const bIsCurrent = b.vaultName === currentVaultName;
      if (aIsCurrent && !bIsCurrent) return -1;
      if (!aIsCurrent && bIsCurrent) return 1;
      return a.vaultName.localeCompare(b.vaultName);
    });

    return groups;
  }, [cloudBackups, currentVaultName]);

  // Auto-select first vault when groups load
  useEffect(() => {
    if (vaultGroups.length > 0 && !selectedVaultId) {
      setSelectedVaultId(vaultGroups[0].vaultId);
    }
  }, [vaultGroups, selectedVaultId]);

  // Get backups for selected vault
  const selectedGroup = useMemo(
    () => vaultGroups.find((g) => g.vaultId === selectedVaultId) ?? null,
    [vaultGroups, selectedVaultId],
  );

  // Group selected backups by date
  const dateGroups = useMemo((): DateGroup[] => {
    if (!selectedGroup) return [];

    const sorted = [...selectedGroup.backups].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

    const groups: DateGroup[] = [];
    let currentLabel = "";

    for (const backup of sorted) {
      const label = getDateLabel(backup.created_at);
      if (label !== currentLabel) {
        currentLabel = label;
        groups.push({ label, backups: [] });
      }
      groups[groups.length - 1].backups.push(backup);
    }

    return groups;
  }, [selectedGroup]);

  const tierName = profile?.is_team_member ? "Team" : (profile?.tier?.display_name ?? "Free");
  const retentionLabel =
    cloudBackupRetentionDays === -1
      ? `Retain backups indefinitely (${tierName})`
      : cloudBackupRetentionDays !== null && cloudBackupRetentionDays > 0
      ? `Retain backups for ${cloudBackupRetentionDays} day${cloudBackupRetentionDays !== 1 ? "s" : ""} (${tierName})`
      : null;

  const handleRestore = async () => {
    if (!restorePath || !restorePassword) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await restoreFromBackup(restorePath, restorePassword, restoreVaultName ?? undefined);
      setRestorePath(null);
      setRestoreVaultName(null);
      setRestorePassword("");
    } catch (err) {
      const msg = errorText(err, "Restore failed");
      setRestoreError(msg);
    } finally {
      setRestoring(false);
    }
  };

  const cancelRestore = () => {
    setRestorePath(null);
    setRestoreVaultName(null);
    setRestorePassword("");
    setRestoreError(null);
  };

  return (
    <Dialog
      open
      title="Cloud backups"
      width={672}
      layer="sync"
      onClose={onClose}
      layout="custom"
      data-cv-backup-manager=""
    >
      <DialogHeader divided />

      {vaultGroups.length === 0 ? (
        <div className="flex h-100 items-center justify-center border-y border-hairline">
          {loadingBackups ? (
            <BusyState text="Loading..." />
          ) : (
            <EmptyState icon="cloud" title="No backups yet" description="Conduit saves a backup each time your vault syncs." />
          )}
        </div>
      ) : (
        <div className="flex h-100 border-y border-hairline">
          <div className="w-48 shrink-0 overflow-y-auto border-r border-hairline px-1 py-2">
            <div className="space-y-0.5">
              {vaultGroups.map((group) => {
                const isCurrent = group.vaultName === currentVaultName;
                const count = `${group.backups.length} backup${group.backups.length !== 1 ? "s" : ""}`;
                return (
                  <ListRow
                    key={group.vaultId}
                    selected={group.vaultId === selectedVaultId}
                    description={isCurrent ? `Open now, ${count}` : count}
                    onClick={() => {
                      setSelectedVaultId(group.vaultId);
                      cancelRestore();
                    }}
                  >
                    <span className="block truncate" onPointerEnter={titleWhenCut}>
                      {group.vaultName}
                    </span>
                  </ListRow>
                );
              })}
            </div>
          </div>

          <div className="min-w-0 flex-1 overflow-y-auto py-4 pr-2 pl-4 [scrollbar-gutter:stable]">
            {!selectedGroup ? (
              <EmptyState compact flush title="Choose a vault to see its backups" />
            ) : (
              <div className="space-y-4">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="min-w-0 truncate text-heading font-semibold text-ink" onPointerEnter={titleWhenCut}>
                    {selectedGroup.vaultName}
                  </h3>
                  {selectedGroup.vaultName === currentVaultName && <Tag className="shrink-0">Open now</Tag>}
                </div>

                {dateGroups.map((group) => (
                  <TrayCard key={group.label} title={group.label}>
                    {group.backups.map((backup) =>
                      restorePath === backup.path ? (
                        <div key={backup.path} className="px-2 pb-2">
                          <div className="flex h-row-lg items-center gap-3">
                            <BackupFacts backup={backup} />
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <TextInput
                                type="password"
                                value={restorePassword}
                                onChange={(e) => setRestorePassword(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleRestore()}
                                placeholder="Master password"
                                autoFocus
                              />
                            </div>
                            <Button variant="primary" onClick={handleRestore} disabled={restoring || !restorePassword} loading={restoring}>
                              Confirm
                            </Button>
                            <Button variant="ghost" onClick={cancelRestore}>
                              Cancel
                            </Button>
                          </div>
                          {restoreError && (
                            <p data-cv-error="" className="mt-1 text-meta text-danger">
                              {restoreError}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div key={backup.path} className="flex h-row-lg items-center gap-3 px-2">
                          <BackupFacts backup={backup} />
                          <Button
                            size="sm"
                            onClick={() => {
                              setRestorePath(backup.path);
                              setRestoreVaultName(backup.vaultName);
                              setRestorePassword("");
                              setRestoreError(null);
                            }}
                          >
                            Restore
                          </Button>
                        </div>
                      ),
                    )}
                  </TrayCard>
                ))}

                {retentionLabel && <p className="text-meta text-ink-muted">{retentionLabel}</p>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* While a restore asks for the password, Confirm is the one filled button. */}
      <DialogFooter divided>
        <Button variant={restorePath === null ? "primary" : "secondary"} onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
