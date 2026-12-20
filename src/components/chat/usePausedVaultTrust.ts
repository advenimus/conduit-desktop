import { useEffect, useState } from "react";
import type { PausedChat } from "../../lib/chatPause";
import { onUnlockDismissed } from "../../lib/unlockDismissed";
import { trustedVault, useTrustStore } from "../../stores/trustStore";

/**
 * "Trust it instead" for a chat paused because its personal vault locked: the vault unlocks the usual
 * way first, and once it is open the trust dialog asks for its master password again. Closing the
 * unlock dialog drops that wish, so a later unlock of the vault does not open the trust dialog. A team vault
 * needs a team admin's allow, so it is not offered here.
 */
export function usePausedVaultTrust(paused: PausedChat | null, vaultOpen: boolean, unlock: () => void): (() => void) | undefined {
  const lock = paused?.lock ?? null;
  const vault = lock?.vault ?? null;
  const trusted = useTrustStore((s) => vault !== null && trustedVault(s.trusted, { vaultId: vault.id, path: null, teamVaultId: null }));
  const [waitingFor, setWaitingFor] = useState<string | null>(null);

  useEffect(() => onUnlockDismissed(() => setWaitingFor(null)), []);

  useEffect(() => {
    if (vault === null || waitingFor !== vault.id || !vaultOpen) return;
    setWaitingFor(null);
    useTrustStore.getState().ask({ vaultId: vault.id, name: vault.name, kind: "personal" });
  }, [vault, waitingFor, vaultOpen]);

  if (lock === null || vault === null || lock.cause !== "locked" || vault.kind !== "personal" || trusted || vaultOpen) return undefined;
  return () => {
    setWaitingFor(vault.id);
    unlock();
  };
}
