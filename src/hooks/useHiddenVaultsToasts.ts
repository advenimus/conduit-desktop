import { useEffect } from "react";
import { toast } from "../components/common/Toast";
import { unsyncedText, unsyncedVaults } from "../components/sync/sync-copy";
import { retryStartupTeamVault } from "../lib/startup-vault";
import { selectVaultsVisible, useShellStore } from "../stores/shellStore";
import { useStartupVaultStore } from "../stores/startupVaultStore";
import { useSyncStore } from "../stores/syncStore";
import { useVaultStore } from "../stores/vaultStore";

/** Raised once, as the problem arises with the pane out of sight; gone once the pane can say it or the problem ends. */
function useToastWhileVaultsHidden(problem: string | null, raise: (problem: string) => string): void {
  useEffect(() => {
    if (!problem || selectVaultsVisible(useShellStore.getState())) return;
    const id = raise(problem);
    const unsubscribe = useShellStore.subscribe((s) => {
      if (!selectVaultsVisible(s)) return;
      unsubscribe();
      toast.dismiss(id);
    });
    return () => {
      unsubscribe();
      toast.dismiss(id);
    };
  }, [problem, raise]);
}

const raiseConnectError = (error: string) =>
  toast.error("Couldn't open the team vault", {
    message: error,
    persistent: true,
    actions: [{ label: "Retry", variant: "primary", onClick: () => void retryStartupTeamVault() }],
  });

const raiseUnsynced = (message: string) =>
  toast.warning("Changes not yet synced", {
    message,
    persistent: true,
    actions: [{ label: "Show vaults", variant: "primary", onClick: () => useShellStore.getState().showVaults() }],
  });

/** The unsynced-changes warning while no vault is open, once startup has decided what opens. */
function useUnsyncedWarning(): string | null {
  const settled = useStartupVaultStore((s) => !s.pending && !s.opening);
  const nothingOpen = useVaultStore((s) => s.openVaults.length === 0);
  const text = useSyncStore((s) => unsyncedVaults(s.state).map(unsyncedText).join(" "));
  return settled && nothingOpen ? text : null;
}

/** What the Vaults pane warns about, said by a toast while the pane is out of sight. */
export function useHiddenVaultsToasts(): void {
  useToastWhileVaultsHidden(useVaultStore((s) => s.autoConnectError), raiseConnectError);
  useToastWhileVaultsHidden(useUnsyncedWarning(), raiseUnsynced);
}
