// Whether a scheduled chat's run may start now. A run belongs to the account that made the scheduled
// chat (local mode's only in local mode), so another account's vaults are never reached for it. A
// run reaching chosen vaults waits until every one of them is open, so it never starts with less than
// it was set up with; a run reaching all open vaults waits until at least one is open. Pure.

import type { ReachVault, VaultReach } from '../chats/vault-reach.js';

export interface RunGateFacts {
  /** The account that made the scheduled chat; null in local mode. */
  readonly owner: string | null;
  /** The account signed in now; null in local mode. */
  readonly viewer: string | null;
  readonly reach: VaultReach;
  /** The vault is open and usable now. */
  isOpen(vaultId: string): boolean;
  /** Some vault is open and usable now. */
  readonly anyOpen: boolean;
}

export type RunGate =
  | { readonly kind: 'start' }
  | { readonly kind: 'wait_for_vaults'; readonly vaults: readonly ReachVault[] }
  | { readonly kind: 'wait_for_any_vault' }
  | { readonly kind: 'not_this_account' };

export function runGate(facts: RunGateFacts): RunGate {
  if (facts.owner !== facts.viewer) return { kind: 'not_this_account' };
  if (facts.reach.kind === 'all') return facts.anyOpen ? { kind: 'start' } : { kind: 'wait_for_any_vault' };
  if (facts.reach.vaults.length === 0) return { kind: 'wait_for_any_vault' };
  const closed = facts.reach.vaults.filter((v) => !facts.isOpen(v.id));
  return closed.length === 0 ? { kind: 'start' } : { kind: 'wait_for_vaults', vaults: closed };
}
