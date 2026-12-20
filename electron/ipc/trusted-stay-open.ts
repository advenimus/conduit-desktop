/**
 * Which open vaults lock when the user steps away (the window closes to the tray, the screen locks,
 * or the idle timer runs out): a trusted vault stays open for agents, every other vault locks.
 */

import type { SessionVault } from '../services/session-record.js';
import type { TrustRecord } from './vault-trust-rules.js';

export interface TrustPolicy {
  readonly records: readonly TrustRecord[];
  /** Whether the vault's team admin allows agent trust for it. */
  teamTrustAllowed(vaultId: string): boolean;
}

export interface AwayLockPlan {
  readonly lock: readonly SessionVault[];
  readonly keep: readonly SessionVault[];
}

function staysOpen(policy: TrustPolicy, vault: SessionVault): boolean {
  if (vault.kind === 'team' && !policy.teamTrustAllowed(vault.vaultId)) return false;
  return policy.records.some((r) => r.vaultId === vault.vaultId && r.kind === vault.kind);
}

export function planAwayLock(open: readonly SessionVault[], policy: TrustPolicy): AwayLockPlan {
  const lock: SessionVault[] = [];
  const keep: SessionVault[] = [];
  for (const vault of open) (staysOpen(policy, vault) ? keep : lock).push(vault);
  return { lock, keep };
}
