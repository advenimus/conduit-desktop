/**
 * Which open sessions a lock closes. A session closes with the vault it was recorded against,
 * and with any lock once that vault is no longer open. Sessions
 * of no vault (a local shell, a server typed in by hand) close when no vault is left open.
 */

import type { SessionVault } from './session-record.js';

export interface ScopedSession {
  readonly session_id: string;
  readonly origin: { readonly vault: SessionVault | null };
}

export interface LockScope {
  readonly sessionIds: readonly string[];
  readonly closeEverything: boolean;
}

export interface HeldVault {
  readonly id: string;
  readonly kind: 'personal' | 'team';
}

/** Exact: the same kind and id. A session or vault of none matches nothing. */
export function sameVault(a: SessionVault | null, b: SessionVault | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.vaultId === b.vaultId;
}

export function vaultRefOf(open: HeldVault): SessionVault {
  return { kind: open.kind, vaultId: open.id };
}

export const LOCKED_WHILE_CONNECTING_MESSAGE = 'The vault was locked while this was connecting.';

interface VaultsOpen {
  readonly openVaults: { get(id: string): { readonly kind: SessionVault['kind']; readonly lockReason: unknown; readonly vault: { isUnlocked(): boolean } } | null };
}

/**
 * For the end of a connect, before the session is recorded. A lock closes the sessions on record, so it misses
 * one that is still connecting: that one is closed here, and never recorded or shown.
 */
export async function refuseIfLocked(state: VaultsOpen, vault: SessionVault | null, close: () => void | Promise<void>): Promise<void> {
  if (vault === null) return;
  const open = state.openVaults.get(vault.vaultId);
  if (open !== null && open.kind === vault.kind && open.lockReason === null && open.vault.isUnlocked()) return;
  await close();
  throw new Error(LOCKED_WHILE_CONNECTING_MESSAGE);
}

export function sessionsClosedByLock(
  sessions: Iterable<ScopedSession>,
  locked: readonly SessionVault[],
  stillOpen: readonly SessionVault[],
): LockScope {
  const open = stillOpen.filter((v) => !locked.some((l) => sameVault(v, l)));
  const all = [...sessions];
  if (open.length === 0) return { sessionIds: all.map((s) => s.session_id), closeEverything: true };
  const closes = (vault: SessionVault | null): boolean =>
    vault !== null && !open.some((v) => sameVault(vault, v));
  return { sessionIds: all.filter((s) => closes(s.origin.vault)).map((s) => s.session_id), closeEverything: false };
}
