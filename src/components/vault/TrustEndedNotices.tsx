import { useEffect } from "react";
import { useTeamStore } from "../../stores/teamStore";
import { useVaultStore } from "../../stores/vaultStore";
import { toast } from "../common/Toast";
import { VAULT_TRUST_ENDED_EVENT, isTrustEndedNotice, trustEndedReason, trustedVaultName } from "./trustEnded";

/** One notice per vault whose trust ended by itself, naming it and why. Stays until dismissed: the window may have been hidden. */
export default function TrustEndedNotices() {
  useEffect(
    () =>
      window.electron.on(VAULT_TRUST_ENDED_EVENT, (payload: unknown) => {
        if (!isTrustEndedNotice(payload)) return;
        const open = useVaultStore.getState().openVaults;
        const teams = useTeamStore.getState().teamVaults;
        for (const vault of payload.vaults) {
          const name = trustedVaultName(vault, open, teams);
          toast.info(`${name} is no longer trusted`, {
            message: `${trustEndedReason(payload.cause)} Agents ask you to unlock it again.`,
            persistent: true,
          });
        }
      }),
    [],
  );
  return null;
}
