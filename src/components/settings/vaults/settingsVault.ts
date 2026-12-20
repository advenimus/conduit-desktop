import type { NamedVault } from "../../vault-panel/named-vaults";

/** An open vault the per-vault Settings pages can act on. */
export type SettingsVault = NamedVault;

/** The pages of the Vaults group that show one vault, picked at the top. */
export const VAULT_PAGES: ReadonlySet<string> = new Set(["security", "backup", "sync"]);

/** The vault the pages start on: the one asked for, else the one the user is working in, else the first open one. */
export function firstSettingsVault(vaults: readonly SettingsVault[], asked: string | null | undefined, working: string | null): string | null {
  const open = (id: string | null | undefined) => (id ? vaults.find((v) => v.id === id)?.id ?? null : null);
  return open(asked) ?? open(working) ?? vaults[0]?.id ?? null;
}
