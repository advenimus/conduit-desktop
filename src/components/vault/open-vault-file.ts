import { useVaultStore } from "../../stores/vaultStore";

/** Shows a personal vault file: one already open comes to front, any other asks for its password. Nothing else closes. */
export async function openVaultFile(vaultPath: string): Promise<void> {
  const alreadyOpen = await useVaultStore.getState().openVault(vaultPath);
  if (!alreadyOpen) document.dispatchEvent(new CustomEvent("conduit:unlock-vault"));
}
