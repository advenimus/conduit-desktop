/**
 * What the Vaults panel's per-vault menu does. Each function takes the vault of the row and names
 * it (open vault id, file or team vault id) in every call: none acts on the vault in front.
 */

import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { confirmVaultLock } from "../../stores/lockWarningStore";
import { isUnreportedId } from "../../stores/open-vault-list";
import { useStartupVaultStore } from "../../stores/startupVaultStore";
import { trustRecordOf, useTrustStore } from "../../stores/trustStore";
import { useVaultStore } from "../../stores/vaultStore";
import { toast } from "../common/Toast";
import type { PanelVault } from "./panel-vaults";

/** The id the main process knows an open vault by, or null for a vault that is locked or not reported yet. */
export function heldId(vault: Pick<PanelVault, "vaultId">): string | null {
  return vault.vaultId !== null && !isUnreportedId(vault.vaultId) ? vault.vaultId : null;
}

async function resetChats(): Promise<void> {
  const { useAiStore } = await import("../../stores/aiStore");
  useAiStore.getState().resetConversationState();
}

/** Locks the vault and stops it opening at start; false when the user stopped at the chat warning. */
export async function closeVaultById(id: string, name: string): Promise<boolean> {
  if (!(await confirmVaultLock(id, name))) return false;
  try {
    await useVaultStore.getState().closeOneVault(id);
  } catch (err) {
    toast.error(`Could not close ${name}`, errorText(err, "Try again."));
    return false;
  }
  void useStartupVaultStore.getState().refresh();
  await resetChats();
  return true;
}

export function closeSection(vault: PanelVault): Promise<boolean> {
  const id = heldId(vault);
  return id === null ? Promise.resolve(false) : closeVaultById(id, vault.name);
}

/** Closes the vault if it is open, then takes its row out of the panel. The file or team data stays. */
export async function removeSection(vault: PanelVault): Promise<boolean> {
  const id = heldId(vault);
  if (id !== null && !(await confirmVaultLock(id, vault.name))) return false;
  try {
    await invoke("vault_remove_from_list", { vaultId: id, path: vault.path, teamVaultId: vault.teamVaultId });
  } catch (err) {
    toast.error(`Could not remove ${vault.name}`, errorText(err, "Try again."));
    return false;
  }
  const trust = trustRecordOf(useTrustStore.getState().trusted, vault);
  if (trust !== null) await useTrustStore.getState().remove(trust.vaultId).catch(() => undefined);
  const store = useVaultStore.getState();
  if (id !== null) await store.followLockedVaults();
  else await store.refreshPanelLists();
  void useStartupVaultStore.getState().refresh();
  if (id !== null) await resetChats();
  return true;
}

export async function revealSection(vault: PanelVault): Promise<void> {
  if (!vault.path) return;
  try {
    await invoke("vault_reveal_file", { path: vault.path });
  } catch (err) {
    toast.error("Could not show the file", errorText(err, "Try again."));
  }
}

export const REMOVE_TITLE = "Remove from list";

/** The question before Remove: the file is not deleted, and what else goes with the row. */
export function removeMessage(vault: Pick<PanelVault, "kind" | "name" | "vaultId">): string {
  const open = heldId(vault) !== null ? " It is closed first." : "";
  if (vault.kind === "team") {
    return `${vault.name} leaves this list on this computer.${open} It is not deleted and your team keeps it. You can open it again from the Vault Hub.`;
  }
  return `${vault.name} leaves this list.${open} The vault file is not deleted and stays where it is. Touch ID for it is turned off, and it no longer opens at start. You can open the file again any time.`;
}
