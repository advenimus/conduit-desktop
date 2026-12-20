/**
 * The VaultAccessHost of each open personal vault. AppState hands the sync manager this proxy at
 * construction; the handlers live in the vault IPC module, which installs them when it registers
 * (state.ts cannot import it without a cycle). for(vault) binds every call to that one vault, so
 * a displacement of one vault soft-locks only it.
 */

import type { LockedReason, VaultAccessHost } from '../vault-session/host.js';

export const ACCESS_NOT_READY_MESSAGE = 'Vault access handlers are not ready';

export interface VaultAccessHandlers<V> {
  blockAccess(vault: V, reason: LockedReason): void;
  softLock(vault: V, reason: LockedReason): void;
  openPrivateInPlace(vault: V, path: string, password: string): Promise<void>;
  createPrivateInPlace(vault: V, path: string, password: string): Promise<void>;
}

export class VaultAccessProxy<V> {
  private target: VaultAccessHandlers<V> | null = null;

  set(handlers: VaultAccessHandlers<V>): void {
    this.target = handlers;
  }

  for(vault: V): VaultAccessHost {
    return {
      blockAccess: (reason) => this.require().blockAccess(vault, reason),
      softLock: (reason) => this.require().softLock(vault, reason),
      openPrivateInPlace: (path, password) => this.require().openPrivateInPlace(vault, path, password),
      createPrivateInPlace: (path, password) => this.require().createPrivateInPlace(vault, path, password),
    };
  }

  private require(): VaultAccessHandlers<V> {
    if (this.target === null) throw new Error(ACCESS_NOT_READY_MESSAGE);
    return this.target;
  }
}
