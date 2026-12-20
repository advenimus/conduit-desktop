import { isUnreportedId } from "./open-vault-list";
import { useVaultStore } from "./vaultStore";

function knownActiveId(): string | null {
  const id = useVaultStore.getState().activeVaultId;
  return id !== null && !isUnreportedId(id) ? id : null;
}

/**
 * The open vault the listed entries are in, by the main process's id, for a session opened from
 * one of them. Null when no vault is open; the main process then refuses the session.
 */
export async function entriesVaultId(): Promise<string | null> {
  if (knownActiveId() === null && useVaultStore.getState().isUnlocked) await useVaultStore.getState().refreshOpenVaults();
  return knownActiveId();
}
