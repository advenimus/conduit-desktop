import { isUnreportedId, type OpenVaultView, type VaultKind } from "../../stores/open-vault-list";
import { vaultFileName } from "./panel-vaults";

/** An open vault with the name the user knows it by, for screens that let the user pick or see which vault. */
export interface NamedVault {
  readonly id: string;
  readonly kind: VaultKind;
  readonly name: string;
  /** A personal vault's file. */
  readonly path: string | null;
  /** Unlocked here (not soft-locked). */
  readonly unlocked: boolean;
}

function nameOf(v: OpenVaultView): string {
  if (v.displayName) return v.displayName;
  if (v.kind === "team") return v.name || "Team vault";
  return v.path ? vaultFileName(v.path) : "Vault";
}

/** Every open vault the main process has reported, in the order opened. */
export function namedOpenVaults(openVaults: readonly OpenVaultView[]): NamedVault[] {
  return openVaults
    .filter((v) => !isUnreportedId(v.id))
    .map((v) => ({ id: v.id, kind: v.kind, name: nameOf(v), path: v.kind === "personal" ? v.path ?? null : null, unlocked: v.unlocked }));
}
