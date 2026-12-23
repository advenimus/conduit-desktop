import { invoke } from "../../lib/electron";
import { useVaultStore } from "../../stores/vaultStore";

export interface TeamVaultRef {
  readonly id: string;
  readonly name: string;
}

/**
 * Shows a team vault: one already open comes to front; any other asks to unlock it, after this
 * device's team key is set up. Nothing else closes.
 */
export async function openTeamVault(vault: TeamVaultRef): Promise<void> {
  if (useVaultStore.getState().openVaults.some((v) => v.kind === "team" && v.id === vault.id)) {
    await useVaultStore.getState().activateVault(vault.id);
    return;
  }
  let hasKey = false;
  try {
    hasKey = await invoke<boolean>("identity_key_exists");
  } catch (err) {
    console.warn("[vault] could not read the device's team key:", err instanceof Error ? err.name : "Error");
  }
  if (!hasKey) {
    document.dispatchEvent(new CustomEvent("conduit:device-setup"));
    return;
  }
  document.dispatchEvent(new CustomEvent("conduit:team-vault-unlock", { detail: vault }));
}
