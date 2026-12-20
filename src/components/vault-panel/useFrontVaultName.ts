import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTeamStore } from "../../stores/teamStore";
import { useVaultStore } from "../../stores/vaultStore";
import { panelVaults } from "./panel-vaults";

/** The name the Vaults panel gives the vault in front, which the header buttons, footer and Settings pages act on; null when none is open. */
export function useFrontVaultName(): string | null {
  const { openVaults, activeVaultId, recentVaults, hiddenTeamVaults, currentVaultPath } = useVaultStore(
    useShallow((s) => ({ openVaults: s.openVaults, activeVaultId: s.activeVaultId, recentVaults: s.recentVaults, hiddenTeamVaults: s.hiddenTeamVaults, currentVaultPath: s.currentVaultPath })),
  );
  const teamVaults = useTeamStore((s) => s.teamVaults);
  return useMemo(
    () => panelVaults({ openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath }).find((v) => v.front && v.state !== "locked")?.name ?? null,
    [openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath],
  );
}

/** How many vaults are open, to tell a screen that acts on one of several from one that acts on the only vault. */
export function useOpenVaultCount(): number {
  return useVaultStore((s) => s.openVaults.filter((v) => v.unlocked).length);
}
