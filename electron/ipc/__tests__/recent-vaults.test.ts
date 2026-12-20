// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { clearRecentVaults, removeRecentVault, withMovedRecentVault, withoutRecentVault, type RecentVaultDeps } from '../recent-vaults.js';

vi.mock('../../services/vault/biometric.js', () => {
  const removed: string[] = [];
  return {
    removed,
    getBiometricService: () => ({ removePassword: (key: string) => removed.push(key), isEnabledForVault: () => false }),
    moveKey: () => false,
    vaultPathToKey: (p: string) => `path:${p}`,
    vaultLineageToKey: (id: string) => `lineage:${id}`,
  };
});

interface Fields {
  recent_vaults: string[];
  last_vault_path: string | null;
  theme: string;
  startup_vault?: import('../startup-plan.js').StoredStartup;
}

const A = '/v/a.conduit';
const B = '/v/b.conduit';

function harness(initial: Fields, removeBiometric: (p: string) => Promise<void> = async () => undefined, endTrust: (p: string | null) => void = () => undefined) {
  let stored = initial;
  const removeAll = vi.fn();
  const forgetAll = vi.fn((_keep: readonly string[]) => 1);
  const deps: RecentVaultDeps<Fields> = {
    read: () => stored,
    write: (s) => {
      stored = s;
    },
    removeBiometric: vi.fn(removeBiometric),
    removeAllBiometric: removeAll,
    forgetAutoUnlockExcept: forgetAll,
    endTrust: vi.fn(endTrust),
  };
  return { deps, stored: () => stored, removeAll, forgetAll };
}

describe('recent vault removal', () => {
  it('drops the vault, moves last_vault_path on and keeps other settings (no mutation)', () => {
    const before: Fields = { recent_vaults: [A, B], last_vault_path: A, theme: 'dark' };
    const after = withoutRecentVault(before, A);
    expect(after).toEqual({ recent_vaults: [B], last_vault_path: B, theme: 'dark' });
    expect(before.recent_vaults).toEqual([A, B]);
    expect(withoutRecentVault({ ...before, last_vault_path: B }, A).last_vault_path).toBe(B);
  });

  it('removes the biometric entry of that vault (lineage and path keys)', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: B, theme: 'x' });
    expect(await removeRecentVault(h.deps, A)).toEqual([B]);
    expect(h.deps.removeBiometric).toHaveBeenCalledWith(A);
    expect(h.stored().recent_vaults).toEqual([B]);
  });

  it('ends trust of the vault at that file first, and of every personal vault when the list is cleared', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: B, theme: 'x' });
    await removeRecentVault(h.deps, A);
    expect(h.deps.endTrust).toHaveBeenCalledWith(A);
    clearRecentVaults(h.deps);
    expect(h.deps.endTrust).toHaveBeenLastCalledWith(null);
  });

  it('a vault whose trust cannot be cleared stays on the list and the removal fails', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x' }, undefined, () => {
      throw new Error('settings not written');
    });
    await expect(removeRecentVault(h.deps, A)).rejects.toThrow('settings not written');
    expect(() => clearRecentVaults(h.deps)).toThrow('settings not written');
    expect(h.stored().recent_vaults).toEqual([A, B]);
  });

  it('a failed biometric cleanup never fails the removal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness({ recent_vaults: [A], last_vault_path: A, theme: 'x' }, () => Promise.reject(new Error('keychain')));
    expect(await removeRecentVault(h.deps, A)).toEqual([]);
    expect(h.stored().last_vault_path).toBeNull();
    warn.mockRestore();
  });

  it('clearing the list removes every stored biometric entry', () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x' });
    expect(clearRecentVaults(h.deps)).toEqual([]);
    expect(h.stored()).toEqual({ recent_vaults: [], last_vault_path: null, theme: 'x' });
    expect(h.removeAll).toHaveBeenCalledTimes(1);
  });
});

describe('the startup vault leaving the recent list (docs/AUTO_UNLOCK.md 3.7)', () => {
  const startup = { kind: 'personal' as const, path: A, lineageId: 'L1' };

  it('Remove resets it to the hub and forgets the saved unlock', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x', startup_vault: startup });
    await removeRecentVault(h.deps, A);
    expect(h.stored().startup_vault).toEqual({ kind: 'hub' });
    expect(h.forgetAll).toHaveBeenCalledTimes(1);
  });

  it('removing another vault keeps the startup vault and its saved unlock', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x', startup_vault: startup });
    await removeRecentVault(h.deps, B);
    expect(h.stored().startup_vault).toEqual(startup);
    expect(h.forgetAll).not.toHaveBeenCalled();
  });

  it('Clear All resets a personal startup vault, keeps a team one, and forgets every saved unlock', () => {
    const h = harness({ recent_vaults: [A], last_vault_path: A, theme: 'x', startup_vault: startup });
    clearRecentVaults(h.deps);
    expect(h.stored().startup_vault).toEqual({ kind: 'hub' });
    expect(h.forgetAll).toHaveBeenCalledTimes(1);
    const team = { kind: 'team' as const, teamVaultId: 't' };
    const t = harness({ recent_vaults: [A], last_vault_path: A, theme: 'x', startup_vault: team });
    clearRecentVaults(t.deps);
    expect(t.stored().startup_vault).toEqual(team);
  });

  it('a failed forget never fails the removal', async () => {
    const h = harness({ recent_vaults: [A], last_vault_path: A, theme: 'x', startup_vault: startup });
    h.forgetAll.mockImplementation(() => {
      throw new Error('fs');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await removeRecentVault(h.deps, A)).toEqual([]);
    warn.mockRestore();
  });
});

describe('one of several startup vaults leaving the recent list', () => {
  const a = { kind: 'personal' as const, path: A, lineageId: 'L1' };
  const b = { kind: 'personal' as const, path: B, lineageId: 'L2' };
  const team = { kind: 'team' as const, teamVaultId: 't' };

  it('Remove drops that vault only, and only its saved unlock goes', async () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x', startup_vault: [a, team, b] });
    await removeRecentVault(h.deps, A);
    expect(h.stored().startup_vault).toEqual([team, b]);
    expect(h.forgetAll).toHaveBeenCalledWith(['L2']);
  });

  it('Clear All keeps the team vault and forgets every saved unlock', () => {
    const h = harness({ recent_vaults: [A, B], last_vault_path: A, theme: 'x', startup_vault: [a, team, b] });
    clearRecentVaults(h.deps);
    expect(h.stored().startup_vault).toEqual(team);
    expect(h.forgetAll).toHaveBeenCalledWith([]);
  });
});

describe('removeBiometricForPath', () => {
  it('removes the lineage key and the legacy path key', async () => {
    const { removeBiometricForPath } = await import('../biometric-lineage.js');
    const bio = (await import('../../services/vault/biometric.js')) as unknown as { removed: string[] };
    const state = { appSync: { lineageForPath: async () => 'L1', currentLineageId: () => null }, currentVaultPath: A };
    await removeBiometricForPath(state as never, A);
    expect(bio.removed).toEqual(['lineage:L1', `path:${A}`]);
  });
});

describe('a vault file that moved (spec 5.9 rebind, Locate, rename)', () => {
  const MOVED = '/v/renamed.conduit';

  it('keeps its place in the recent list and stays the last vault (no mutation)', () => {
    const before: Fields = { recent_vaults: [A, B], last_vault_path: A, theme: 'dark' };
    expect(withMovedRecentVault(before, A, MOVED)).toEqual({ recent_vaults: [MOVED, B], last_vault_path: MOVED, theme: 'dark' });
    expect(before).toEqual({ recent_vaults: [A, B], last_vault_path: A, theme: 'dark' });
  });

  it('never lists the new path twice and leaves another last vault alone', () => {
    const before: Fields = { recent_vaults: [B, A, MOVED], last_vault_path: B, theme: 'x' };
    expect(withMovedRecentVault(before, A, MOVED)).toEqual({ recent_vaults: [B, MOVED], last_vault_path: B, theme: 'x' });
  });

  it('changes nothing when the old path was not listed', () => {
    const before: Fields = { recent_vaults: [B], last_vault_path: null, theme: 'x' };
    expect(withMovedRecentVault(before, A, MOVED)).toEqual(before);
  });
});
