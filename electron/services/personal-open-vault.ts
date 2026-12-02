/**
 * Keeps the open-vault registry in step with the sync slot's one personal vault (open or
 * soft-locked), and backs AppState.personalLockReason with that vault's lock reason.
 */

import type { OpenVault, OpenVaultRegistry } from './open-vaults.js';
import type { LockedReason } from './vault-session/host.js';

export class PersonalOpenVault<V> {
  /**
   * The reason last set. The old field kept it with no vault held too (cleared only by the next
   * unlock), so it carries over to the next vault the slot holds.
   */
  private carried: LockedReason | null = null;

  constructor(private readonly registry: OpenVaultRegistry<V>) {}

  /** The slot now holds the vault with `lineageId`, or nothing (null). */
  follow(lineageId: string | null, vault: V): void {
    for (const open of this.registry.list('personal')) {
      if (open.id !== lineageId) this.registry.close(open.id);
    }
    if (lineageId !== null && this.registry.get(lineageId) === null) {
      this.registry.open({ id: lineageId, kind: 'personal', vault, lockReason: this.carried });
    }
  }

  get lockReason(): LockedReason | null {
    const held = this.held();
    return held === null ? this.carried : held.lockReason;
  }

  set lockReason(reason: LockedReason | null) {
    this.carried = reason;
    const held = this.held();
    if (held !== null) this.registry.setLockReason(held.id, reason);
  }

  private held(): OpenVault<V> | null {
    return this.registry.list('personal')[0] ?? null;
  }
}
