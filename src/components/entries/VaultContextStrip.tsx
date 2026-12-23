import { Callout } from "../ui";
import { useVaultStore } from "../../stores/vaultStore";
import { useTeamStore } from "../../stores/teamStore";
import { useFrontVaultName } from "../vault-panel/useFrontVaultName";
import { vaultFileName } from "../vault-panel/panel-vaults";

/** "Saving to <vault>" under the entry and folder dialog titles. */
export function VaultContextStrip() {
  const vaultType = useVaultStore((s) => s.vaultType);
  const teamVaultId = useVaultStore((s) => s.teamVaultId);
  const currentVaultPath = useVaultStore((s) => s.currentVaultPath);
  const teamVaultName = useTeamStore((s) => s.teamVaults.find((v) => v.id === teamVaultId)?.name);
  const isTeam = vaultType === "team";
  const panelName = useFrontVaultName();
  const vaultName = panelName ?? (isTeam ? teamVaultName ?? "Team vault" : currentVaultPath ? vaultFileName(currentVaultPath) : "Personal vault");

  return (
    <p data-cv-saving-to="" className="shrink-0 truncate border-b border-divider px-4 pb-2 text-meta text-ink-muted">
      Saving to <span className="text-ink-secondary">{vaultName}</span>
      {isTeam && ", a team vault"}
    </p>
  );
}

export function ViewOnlyNotice() {
  return (
    <Callout tone="warning" size="sm" icon="lock" className="mx-4 mt-2 shrink-0">
      You have view-only access to this folder
    </Callout>
  );
}
