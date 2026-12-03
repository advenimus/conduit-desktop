import { invoke } from "./electron";
import { entriesVaultId } from "../stores/entryVault";

/**
 * Calls a main-process channel that reads or changes vault data, naming the vault: the one given,
 * else the vault on screen. With no vault open it names none (null) and the main process refuses.
 */
export async function vaultInvoke<T>(channel: string, args: Record<string, unknown> = {}, vaultId?: string | null): Promise<T> {
  const named = vaultId !== undefined ? vaultId : await entriesVaultId();
  return invoke<T>(channel, { ...args, vaultId: named });
}
