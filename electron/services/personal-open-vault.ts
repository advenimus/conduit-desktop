/**
 * Keeps the open-vault registry in step with the personal vaults the sync manager holds (open or
 * soft-locked), one entry per lineage id, with each vault's own lock reason.
 */

import type { OpenVault, OpenVaultRegistry } from './open-vaults.js';
import type { LockedReason } from './vault-session/host.js';

export class PersonalOpenVault<V> {
  constructor(private readonly registry: OpenVaultRegistry<V>) {}

  /** The sync manager now holds `vault` under `lineageId` (a re-open after a soft lock replaces it). */
  opened(lineageId: string, vault: V): void {
    if (this.registry.get(lineageId) !== null) this.registry.close(lineageId);
    this.registry.open({ id: lineageId, kind: 'personal', vault });
  }

  closed(lineageId: string): void {
    if (this.registry.get(lineageId)?.kind === 'personal') this.registry.close(lineageId);
  }

  /** The lock reason of one open vault (another device took it over); nothing for a vault not held. */
  setReasonOf(vault: V, reason: LockedReason | null): void {
    const held = this.entryOf(vault);
    if (held !== null) this.registry.setLockReason(held.id, reason);
  }

  private entryOf(vault: V): OpenVault<V> | null {
    return this.registry.list('personal').find((o) => o.vault === vault) ?? null;
  }
}
