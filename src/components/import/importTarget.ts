import { useMemo, useState } from "react";
import { isUnreportedId, type OpenVaultView } from "../../stores/open-vault-list";
import { useVaultStore } from "../../stores/vaultStore";

export interface ImportChoice {
  readonly id: string;
  readonly label: string;
}

const VAULT_EXTENSION = /\.conduit$/i;

function fileName(path: string): string {
  return (path.split(/[/\\]/).pop() ?? path).replace(VAULT_EXTENSION, "");
}

function vaultLabel(vault: OpenVaultView): string {
  if (vault.kind === "team") return vault.name ? `${vault.name} (team)` : "Team vault";
  return vault.path ? `${fileName(vault.path)} (personal)` : "Personal vault";
}

/** The vaults an import can go into: every open, unlocked vault the main process has reported. */
export function importChoices(openVaults: readonly OpenVaultView[]): ImportChoice[] {
  return openVaults.filter((v) => v.unlocked && !isUnreportedId(v.id)).map((v) => ({ id: v.id, label: vaultLabel(v) }));
}

export interface ImportTarget {
  readonly choices: readonly ImportChoice[];
  /** More than one vault is open: the user must choose. */
  readonly asks: boolean;
  /** The vault to import into; undefined means the vault on screen; null means not chosen yet. */
  readonly vaultId: string | null | undefined;
  choose(id: string | null): void;
}

/** Which vault an import goes into: the only open vault, or the one the user chooses. */
export function useImportTarget(): ImportTarget {
  const openVaults = useVaultStore((s) => s.openVaults);
  const choices = useMemo(() => importChoices(openVaults), [openVaults]);
  const [chosen, choose] = useState<string | null>(null);
  const asks = choices.length > 1;
  const vaultId = asks ? (choices.some((c) => c.id === chosen) ? chosen : null) : choices[0]?.id;
  return { choices, asks, vaultId, choose };
}
