import { useEffect, useMemo } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import { useAuthStore } from "../../stores/authStore";
import { Button, SECTION_LABEL_CLASS, Spinner } from "@conduit/design-system";

interface Props {
  onOpenManager: () => void;
}

export default function BackupHistoryPanel({ onOpenManager }: Props) {
  const {
    cloudBackups,
    cloudBackupRetentionDays,
    loadingBackups,
    listCloudBackups,
    getCloudBackupRetention,
  } = useVaultStore();
  const profile = useAuthStore((s) => s.profile);

  useEffect(() => {
    listCloudBackups();
    getCloudBackupRetention();
  }, [listCloudBackups, getCloudBackupRetention]);

  const tierName = profile?.is_team_member ? "Team" : (profile?.tier?.display_name ?? "Free");
  const limitLabel =
    cloudBackupRetentionDays === -1
      ? `Retain backups indefinitely (${tierName})`
      : cloudBackupRetentionDays !== null && cloudBackupRetentionDays > 0
      ? `Retain backups for ${cloudBackupRetentionDays} day${cloudBackupRetentionDays !== 1 ? "s" : ""} (${tierName})`
      : null;

  const vaultCount = useMemo(
    () => new Set(cloudBackups.map((b) => b.vaultId)).size,
    [cloudBackups],
  );

  return (
    <div className="space-y-1 border-t border-hairline pt-3">
      <div className="flex items-baseline justify-between gap-4">
        <span className={SECTION_LABEL_CLASS}>Backup history</span>
        {limitLabel && <span className="min-w-0 text-right text-meta text-ink-muted">{limitLabel}</span>}
      </div>

      {loadingBackups ? (
        <div className="flex min-h-control-sm items-center">
          <Spinner small text="Loading backups..." className="text-ink-muted" />
        </div>
      ) : cloudBackups.length === 0 ? (
        <p className="flex min-h-control-sm items-center text-meta text-ink-muted">Conduit saves a backup each time your vault syncs.</p>
      ) : (
        <div className="flex min-h-control-sm items-center justify-between gap-4">
          <span className="text-meta text-ink-muted tabular-nums">
            {cloudBackups.length} backup{cloudBackups.length !== 1 ? "s" : ""} across {vaultCount} vault{vaultCount !== 1 ? "s" : ""}
          </span>
          <Button variant="link" size="sm" onClick={onOpenManager}>
            Manage backups...
          </Button>
        </div>
      )}
    </div>
  );
}
