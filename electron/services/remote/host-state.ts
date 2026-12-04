/**
 * What this computer tells its paired phones about its vaults: it needs an unlock while a vault
 * trusted here is locked (after a restart, until someone unlocks it at the computer), and which ones.
 * Chats that reach a locked trusted vault wait for it, so the phone shows them paused with a banner
 * and turns New chat off. A vault that cannot be unlocked here (its file is gone, or its team admin no
 * longer allows trust) is left out. Pure.
 */

import type { TrustRecord } from '../../ipc/vault-trust-rules.js';
import { TEAM_VAULT_NAME, vaultFileName } from '../vault-name.js';

export interface HostStateFacts {
  /** The trust in force on this computer for the signed-in account. */
  readonly records: readonly TrustRecord[];
  fileExists(path: string): boolean;
  /** The vault is open and usable now. */
  isOpen(vaultId: string): boolean;
  teamTrustAllowed(vaultId: string): boolean;
  /** A team vault's name as last read, or null. */
  teamVaultName(vaultId: string): string | null;
}

export interface HostUnlockState {
  readonly needsUnlock: boolean;
  readonly lockedVaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

function nameOf(record: TrustRecord, facts: HostStateFacts): string | null {
  if (record.kind === 'team') return facts.teamTrustAllowed(record.vaultId) ? (facts.teamVaultName(record.vaultId) ?? TEAM_VAULT_NAME) : null;
  return record.path !== null && facts.fileExists(record.path) ? vaultFileName(record.path) : null;
}

export function hostUnlockState(facts: HostStateFacts): HostUnlockState {
  const lockedVaults: { id: string; name: string }[] = [];
  for (const record of facts.records) {
    const name = nameOf(record, facts);
    if (name !== null && !facts.isOpen(record.vaultId)) lockedVaults.push({ id: record.vaultId, name });
  }
  return { needsUnlock: lockedVaults.length > 0, lockedVaults };
}
