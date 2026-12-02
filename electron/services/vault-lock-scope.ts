/**
 * Which open sessions a lock closes. A session closes with the vault it was recorded against,
 * and with any lock once that vault is no longer open (a file moved or renamed since). Sessions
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
  readonly vault: { getFilePath(): string };
}

/** Personal sessions record the vault file; team sessions the team vault id. */
export function vaultRefOf(open: HeldVault): SessionVault {
  return open.kind === 'team' ? { kind: 'team', vaultId: open.id } : { kind: 'personal', path: open.vault.getFilePath() };
}

function keyOf(v: SessionVault): string {
  return v.kind === 'personal' ? `personal:${v.path}` : `team:${v.vaultId}`;
}

export function sameVault(a: SessionVault, b: SessionVault): boolean {
  return keyOf(a) === keyOf(b);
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
