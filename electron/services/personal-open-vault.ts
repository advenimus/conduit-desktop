/**
 * Keeps the open-vault registry in step with the personal vaults the sync manager holds (open or
 * soft-locked), one entry per lineage id, and backs AppState.personalLockReason with the
 * selected vault's lock reason.
 */

import type { OpenVault, OpenVaultRegistry } from './open-vaults.js';
import type { LockedReason } from './vault-session/host.js';

export class PersonalOpenVault<V> {
  /**
   * The reason last set for the selected vault. The old field kept it with no vault held too
   * (cleared only by the next unlock), so it is read back while the selected vault is not held.
   */
  private carried: LockedReason | null = null;

  constructor(
    private readonly registry: OpenVaultRegistry<V>,
    private readonly selected: () => V,
  ) {}

  /** The sync manager now holds `vault` under `lineageId` (a re-open after a soft lock replaces it). */
  opened(lineageId: string, vault: V): void {
    if (this.registry.get(lineageId) !== null) this.registry.close(lineageId);
    if (vault === this.selected()) this.carried = null;
    this.registry.open({ id: lineageId, kind: 'personal', vault });
  }

  closed(lineageId: string): void {
    if (this.registry.get(lineageId)?.kind === 'personal') this.registry.close(lineageId);
  }

  get lockReason(): LockedReason | null {
    const held = this.entryOf(this.selected());
    return held === null ? this.carried : held.lockReason;
  }

  set lockReason(reason: LockedReason | null) {
    this.setReasonOf(this.selected(), reason);
  }

  /** The lock reason of one open vault (a soft lock of a vault that is not selected). */
  setReasonOf(vault: V, reason: LockedReason | null): void {
    if (vault === this.selected()) this.carried = reason;
    const held = this.entryOf(vault);
    if (held !== null) this.registry.setLockReason(held.id, reason);
  }

  private entryOf(vault: V): OpenVault<V> | null {
    return this.registry.list('personal').find((o) => o.vault === vault) ?? null;
  }
}
