import { useState, useEffect } from "react";
import { useAuthStore } from "../../../stores/authStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useAiStore } from "../../../stores/aiStore";
import BackupManagerDialog from "../../vault/BackupManagerDialog";
import { HINT } from "../settings-styles";
import { CloudBackupSection } from "./backup/CloudBackupSection";
import { LocalBackupSection } from "./backup/LocalBackupSection";
import type { SettingsVault } from "../vaults/settingsVault";

/** Settings > Vaults > Backup: local and cloud backup of the vault picked at the top. */
export default function BackupTab({ vault }: { vault: SettingsVault | null }) {
  const { user, authMode } = useAuthStore();
  const { fetchCloudSyncState, fetchLocalBackupState, listLocalBackups } = useVaultStore();
  const cloudSyncAllowed = useAiStore((s) => s.tierCapabilities?.cloud_sync_enabled ?? false);
  const [showBackupManager, setShowBackupManager] = useState(false);
  const personalId = vault?.kind === "personal" && vault.unlocked ? vault.id : null;

  useEffect(() => {
    if (personalId === null) return;
    // Another vault's numbers never show under this one while its own load.
    useVaultStore.setState({ localBackupState: null, cloudSyncState: null, localBackups: [] });
    void fetchCloudSyncState(personalId);
    void fetchLocalBackupState(personalId);
    void listLocalBackups(personalId);
  }, [personalId, fetchCloudSyncState, fetchLocalBackupState, listLocalBackups]);

  if (vault === null) return null;
  if (vault.kind === "team") {
    return <p className={`py-4 ${HINT}`}>{vault.name} is a team vault. Your team keeps it on the server; backups here are for personal vaults.</p>;
  }
  if (personalId === null) return <p className={`py-4 ${HINT}`}>Unlock {vault.name} to change its backups.</p>;

  return (
    <div className="space-y-4">
      <LocalBackupSection key={personalId} vaultId={personalId} />
      {user && authMode === "authenticated" && (
        <CloudBackupSection key={`cloud-${personalId}`} vaultId={personalId} allowed={cloudSyncAllowed} onOpenManager={() => setShowBackupManager(true)} />
      )}
      {showBackupManager && <BackupManagerDialog onClose={() => setShowBackupManager(false)} />}
    </div>
  );
}
