/**
 * Which vault a backup restore writes into: always the vault the backup came from. The backup's
 * own vault id (lineage when a vault id is unknown) picks an open vault; a backup of a vault that
 * is not open may only replace a missing file, a file of the same vault, or a file that does not
 * open. It never overwrites another vault, open or closed.
 */

export interface VaultIdentity {
  readonly vaultId: string | null;
  readonly lineageId: string | null;
}

export interface OpenVaultForRestore extends VaultIdentity {
  readonly lineageId: string;
  /** The vault's file, resolved the same way as the fallback path. */
  readonly path: string;
  /** The restore request names this vault (the vault on screen). */
  readonly named: boolean;
  /** Another device took it: its key is gone until it is opened again. */
  readonly softLocked: boolean;
}

/** The file the request names (local: the named vault's file, else the last vault file; cloud: by vault name). */
export interface RestoreFallback {
  readonly path: string;
  readonly identity: VaultIdentity | 'missing' | 'unreadable';
}

export type RestoreTarget =
  | { readonly kind: 'open'; readonly lineageId: string; readonly path: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'refused'; readonly reason: 'not-open' | 'other-vault' | 'ambiguous' };

export function sameVault(a: VaultIdentity, b: VaultIdentity): boolean {
  if (a.vaultId !== null && b.vaultId !== null) return a.vaultId === b.vaultId;
  return a.lineageId !== null && a.lineageId === b.lineageId;
}

function intoOpen(vault: OpenVaultForRestore): RestoreTarget {
  if (vault.softLocked) return { kind: 'refused', reason: 'not-open' };
  return { kind: 'open', lineageId: vault.lineageId, path: vault.path };
}

export function chooseRestoreTarget(input: {
  readonly backup: VaultIdentity;
  readonly open: readonly OpenVaultForRestore[];
  readonly fallback: RestoreFallback;
}): RestoreTarget {
  const { backup, open, fallback } = input;
  const matches = open.filter((v) => sameVault(backup, v));
  if (matches.length === 1) return intoOpen(matches[0]);
  if (matches.length > 1) {
    const named = matches.find((v) => v.named);
    return named === undefined ? { kind: 'refused', reason: 'ambiguous' } : intoOpen(named);
  }
  if (open.some((v) => v.path === fallback.path)) return { kind: 'refused', reason: 'other-vault' };
  const { identity } = fallback;
  if (typeof identity === 'object' && !sameVault(backup, identity)) return { kind: 'refused', reason: 'other-vault' };
  return { kind: 'file', path: fallback.path };
}
