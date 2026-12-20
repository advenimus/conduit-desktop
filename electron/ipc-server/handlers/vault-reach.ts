/** What the entry and credential handlers share: the one vault a request reaches, and how results name it. */

import type { ConduitVault } from '../../services/vault/vault.js';
import { errorResponse, type IpcResponse } from '../ipc-response.js';
import type { RequestVault, VaultLabel } from '../request-vault.js';

export const VAULT_LOCKED_MESSAGE = 'Vault is locked';

/** The vault the request acts on, or the locked error when it is not unlocked now. */
export function oneVault(reached: RequestVault<ConduitVault>): ConduitVault | IpcResponse {
  return reached.unlocked() ?? reached.locked(VAULT_LOCKED_MESSAGE);
}

export function isResponse(value: ConduitVault | IpcResponse): value is IpcResponse {
  return (value as IpcResponse).type === 'Error';
}

/** `{ vault: { id, name } }` for a result of a named vault; nothing for the vault in front, which has no registry id. */
export function vaultField(reached: RequestVault<ConduitVault>): { vault?: VaultLabel } {
  const label = reached.reached()[0]?.label ?? null;
  return label === null ? {} : { vault: label };
}

/** The vaults a list reads, each with its label, and the open vaults it skipped because they are locked. */
export function listedVaults(reached: RequestVault<ConduitVault>): IpcResponse | {
  readonly vaults: { readonly vault: ConduitVault; readonly label: VaultLabel | null }[];
  readonly skipped: { readonly id: string; readonly name: string; readonly reason: string }[];
} {
  const vaults = reached.reached();
  if (vaults.length === 0) return reached.locked(VAULT_LOCKED_MESSAGE);
  return { vaults, skipped: reached.skipped() };
}

/** A folder id given to a named vault must be one of its folders; vault copies share folder ids too. */
export function folderRefusal(vault: ConduitVault, folderId: string | null | undefined, reached: RequestVault<ConduitVault>): IpcResponse | null {
  const label = reached.reached()[0]?.label ?? null;
  if (!folderId || label === null || vault.listFolders().some((f) => f.id === folderId)) return null;
  return errorResponse(
    'NOT_FOUND',
    `No folder with id ${folderId} in the vault "${label.name}" (id ${label.id}). List results say which vault each folder is in; name that vault.`,
  );
}
