// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { frontVault } from '../request-vault.js';

/** Like AppState: the single-vault accessors are methods on the prototype, not own fields. */
class FrontState {
  readonly vault = { isUnlocked: () => true, getFilePath: () => '/v/Work.conduit' };
  readonly currentVaultPath = '/v/Work.conduit';
  readonly personalLockReason = null;
  readonly teamVaultManager = { getActiveVaultId: () => null, getActiveVaultName: () => null };
  readonly openVaults = { list: () => [{ id: 'lin-work', vault: this.vault }] };
  readonly appSync = { hasConflictForEntry: (id: string) => id === 'e1' };

  getActiveVault(): object {
    return this.vault;
  }
}

describe('the vault in front', () => {
  it('reads has_conflict from a state whose accessors are class methods', () => {
    const front = frontVault(new FrontState());
    expect(front.hasConflict('e1')).toBe(true);
    expect(front.hasConflict('e2')).toBe(false);
  });
});
