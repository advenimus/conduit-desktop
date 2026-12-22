import { useEffect } from "react";
import { toast } from "../components/common/Toast";
import { retryStartupTeamVault } from "../lib/startup-vault";
import { selectVaultsVisible, useShellStore } from "../stores/shellStore";
import { useVaultStore } from "../stores/vaultStore";

/** The startup team vault's connect error shows in the Vaults pane; with the pane out of sight a toast says it instead. */
export function useStartupConnectErrorToast(): void {
  const error = useVaultStore((s) => s.autoConnectError);

  useEffect(() => {
    if (!error || selectVaultsVisible(useShellStore.getState())) return;
    const id = toast.error("Couldn't open the team vault", {
      message: error,
      persistent: true,
      actions: [{ label: "Retry", variant: "primary", onClick: () => void retryStartupTeamVault() }],
    });
    return () => toast.dismiss(id);
  }, [error]);
}
