/**
 * Closing a vault from the Vaults panel, removing it from the panel, and showing its file. Close is
 * Lock (the same flow, so sessions close and the device lease or cloud lock is released the same
 * way) plus "does not open at start". Each call names the vault it acts on; none acts on the
 * vault in front.
 */

import type { StartupItem } from './startup-plan.js';

const PATH_REQUIRED_MESSAGE = 'Choose a vault file.';
const UNKNOWN_FILE_MESSAGE = 'Conduit does not know this vault file.';

export interface CloseVaultDeps {
  /** The open vault under this id (a personal vault's file is read before it locks). */
  open(vaultId: string): { readonly kind: 'personal' | 'team'; readonly path: string | null } | null;
  /** The lock flow of one vault; true when it was open. Throws when the lock fails. */
  lock(vaultId: string): Promise<boolean>;
  /** The vault stops opening at start and its saved unlock goes. */
  stopOpeningAtStart(item: StartupItem): void;
  /** The "last team vault used" rule stops naming this vault. */
  forgetLastTeamVault(teamVaultId: string): void;
}

/** True when the vault was open. If the lock throws, the start settings stay as they are. */
export async function closeVault(deps: CloseVaultDeps, vaultId: string): Promise<boolean> {
  const open = deps.open(vaultId);
  if (open === null) return false;
  await deps.lock(vaultId);
  if (open.kind === 'team') {
    deps.stopOpeningAtStart({ kind: 'team', teamVaultId: vaultId });
    deps.forgetLastTeamVault(vaultId);
  } else if (open.path !== null) {
    deps.stopOpeningAtStart({ kind: 'personal', path: open.path, lineageId: vaultId });
  }
  return true;
}

export interface RemoveFromListDeps extends CloseVaultDeps {
  /** Drops the file from recent vaults (and its startup entry and Touch ID password); returns the new list. */
  removeRecent(vaultPath: string): Promise<string[]>;
  /** Hides the team vault in the panel on this computer; returns every hidden id. */
  hideTeamVault(teamVaultId: string): string[];
  /** Ends the team vault's trust on this computer; throws when it cannot. */
  endTeamTrust(teamVaultId: string): void;
}

export interface RemoveFromListRequest {
  readonly vaultId: string | null;
  readonly path: string | null;
  readonly teamVaultId: string | null;
}

export interface RemoveFromListResult {
  readonly recentVaults: readonly string[] | null;
  readonly hiddenTeamVaults: readonly string[] | null;
}

function textOrNull(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

export function parseRemoveRequest(args: unknown): RemoveFromListRequest {
  const a = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>;
  return { vaultId: textOrNull(a.vaultId), path: textOrNull(a.path), teamVaultId: textOrNull(a.teamVaultId) };
}

/** The vault closes first when it is open and is no longer trusted; its file or team data is never deleted. */
export async function removeFromList(deps: RemoveFromListDeps, req: RemoveFromListRequest): Promise<RemoveFromListResult> {
  if (req.teamVaultId !== null) {
    await closeVault(deps, req.teamVaultId);
    deps.stopOpeningAtStart({ kind: 'team', teamVaultId: req.teamVaultId });
    deps.forgetLastTeamVault(req.teamVaultId);
    deps.endTeamTrust(req.teamVaultId);
    return { recentVaults: null, hiddenTeamVaults: deps.hideTeamVault(req.teamVaultId) };
  }
  if (req.path === null) throw new Error(PATH_REQUIRED_MESSAGE);
  if (req.vaultId !== null) await closeVault(deps, req.vaultId);
  return { recentVaults: await deps.removeRecent(req.path), hiddenTeamVaults: null };
}

export interface RevealFileDeps {
  isKnownFile(filePath: string): boolean;
  show(filePath: string): void;
}

/** Only a vault file Conduit already lists or holds open; never an arbitrary path. */
export function revealVaultFile(deps: RevealFileDeps, args: unknown): void {
  const filePath = textOrNull((args as { path?: unknown } | null | undefined)?.path);
  if (filePath === null) throw new Error(PATH_REQUIRED_MESSAGE);
  if (!deps.isKnownFile(filePath)) throw new Error(UNKNOWN_FILE_MESSAGE);
  deps.show(filePath);
}
