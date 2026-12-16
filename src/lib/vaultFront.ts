import { useVaultStore } from "../stores/vaultStore";

/**
 * Brings `vaultId` to front, as a click in its tree would, so what opens next reads and acts on that
 * vault. Resolves once the vault's lists are the ones shown. No vault named: the one in front stays.
 */
export async function bringVaultToFront(vaultId: string | null | undefined): Promise<void> {
  if (vaultId == null || useVaultStore.getState().activeVaultId === vaultId) return;
  await useVaultStore.getState().activateVault(vaultId);
}
