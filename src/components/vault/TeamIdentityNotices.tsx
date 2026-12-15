import { useEffect } from "react";
import { toast } from "../common/Toast";
import { openTeamVaultSettings } from "../vault-panel/useVaultSections";
import { TEAM_IDENTITY_NOTICE_EVENT, isIdentityNotice } from "./identityKeys";

function waitingTitle(names: readonly string[], vaultName: string | null): string {
  const who = names.length === 1 ? `${names[0]} is` : `${names.length} team admins are`;
  return `${who} waiting to join ${vaultName ?? "this vault"}`;
}

/** Tells the user when a vault key was not shared because of a teammate's key, and when team admins wait to be added. */
export default function TeamIdentityNotices() {
  useEffect(
    () =>
      window.electron.on(TEAM_IDENTITY_NOTICE_EVENT, (payload: unknown) => {
        if (!isIdentityNotice(payload)) return;
        if (payload.kind === "refused") {
          toast.error("Vault key not shared", { message: payload.message, persistent: true });
          return;
        }
        toast.info(waitingTitle(payload.names, payload.vaultName), {
          message: "Compare their safety numbers, then add them in the vault's Members.",
          actions: [
            {
              label: "Review",
              variant: "primary",
              onClick: () => void openTeamVaultSettings(payload.teamVaultId),
            },
          ],
        });
      }),
    [],
  );
  return null;
}
