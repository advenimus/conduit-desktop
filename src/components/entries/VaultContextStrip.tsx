import { Callout } from "@conduit/design-system";
import { useVaultStore } from "../../stores/vaultStore";
import { useTeamStore } from "../../stores/teamStore";
import { useFrontVaultName } from "../vault-panel/useFrontVaultName";
import { vaultFileName } from "../vault-panel/panel-vaults";
import { titleWhenCut } from "../../lib/cutTitle";

/** "Saving to <vault>": the line under the title of the entry and folder dialogs. */
export function VaultContextStrip() {
  const vaultType = useVaultStore((s) => s.vaultType);
  const teamVaultId = useVaultStore((s) => s.teamVaultId);
  const currentVaultPath = useVaultStore((s) => s.currentVaultPath);
  const teamVaultName = useTeamStore((s) => s.teamVaults.find((v) => v.id === teamVaultId)?.name);
  const isTeam = vaultType === "team";
  const panelName = useFrontVaultName();
  const vaultName = panelName ?? (isTeam ? teamVaultName ?? "Team vault" : currentVaultPath ? vaultFileName(currentVaultPath) : "Personal vault");

  return (
    <span data-cv-saving-to="" onPointerEnter={titleWhenCut} className="block truncate">
      Saving to <span className="text-ink-secondary">{vaultName}</span>
      {isTeam && ", a team vault"}
    </span>
  );
}

export function ViewOnlyNotice() {
  return (
    <Callout tone="warning" size="sm" icon="lock" className="mx-4 mb-2 shrink-0">
      You have view-only access to this folder
    </Callout>
  );
}
