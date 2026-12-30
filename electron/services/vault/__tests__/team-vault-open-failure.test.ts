// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ConduitVault } from '../vault.js';

vi.mock('../team-crypto.js', () => ({
  loadPrivateKey: () => Buffer.from('private'),
  derivePublicKey: () => Buffer.from('public'),
  generateVEK: () => Buffer.alloc(32),
  wrapVEK: () => ({}),
  unwrapVEK: () => Buffer.alloc(32),
  identityPins: {},
}));

const { TeamVaultManager } = await import('../team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');

/** A server where the vault exists but this user's key wrap is missing. */
function dbWithoutKeyWrap() {
  const single = (table: string) => async () =>
    table === 'team_vaults' ? { data: { id: 'tv-2', team_id: 'org-1', key_version: 1, name: 'Office' }, error: null } : { data: null, error: { message: 'none' } };
  return {
    from: (table: string) => {
      const chain = { select: () => chain, eq: () => chain, single: single(table) };
      return chain;
    },
  };
}

function fakeVault() {
  const v = { locked: false, lock: () => void (v.locked = true), isUnlocked: () => !v.locked };
  return v;
}

function managerHolding(first: ReturnType<typeof fakeVault>) {
  const auth = {
    getDb: () => dbWithoutKeyWrap(),
    getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1' }, profile: { is_team_member: false } }),
  };
  const held = new Set<string>(['tv-1']);
  const lock = {
    acquireCloudLock: vi.fn(async (id: string) => {
      held.add(id);
      return { success: true };
    }),
    releaseCloudLock: vi.fn(async (id: string) => void held.delete(id)),
    holds: (id: string) => held.has(id),
  };
  const registry = new OpenVaultRegistry<ConduitVault>();
  const mgr = new TeamVaultManager(auth as never, registry);
  mgr.setVaultLockService(lock as never);
  (mgr as unknown as { holdOpen(v: object, id: string, n: string, t: string): void }).holdOpen(first, 'tv-1', 'Clinic', 'org-1');
  return { mgr, lock, held, registry };
}

describe('a team vault that fails to open', () => {
  it('gives back the cloud lock it took and keeps the open vault and its lock', async () => {
    const first = fakeVault();
    const { mgr, lock, held, registry } = managerHolding(first);
    await expect(mgr.openTeamVault('tv-2')).rejects.toThrow('You are not a member of this vault');
    expect(lock.releaseCloudLock).toHaveBeenCalledWith('tv-2');
    expect(lock.releaseCloudLock).not.toHaveBeenCalledWith('tv-1');
    expect([...held]).toEqual(['tv-1']);
    expect(first.locked).toBe(false);
    expect(mgr.openVaultIds()).toEqual(['tv-1']);
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1']);
  });
});

describe('a second team vault that opens', () => {
  it('opens beside the first, which stays open with its cloud lock', () => {
    const first = fakeVault();
    const { mgr, lock, registry } = managerHolding(first);
    (mgr as unknown as { holdOpen(v: object, id: string, n: string, t: string): void }).holdOpen(fakeVault(), 'tv-2', 'Office', 'org-1');
    expect(first.locked).toBe(false);
    expect(lock.releaseCloudLock).not.toHaveBeenCalled();
    expect(registry.activeId()).toBe('tv-2');
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1', 'tv-2']);
  });
});

describe('two overlapping opens of the same team vault', () => {
  it('the later one keeps the cloud lock both took', () => {
    const first = fakeVault();
    const { mgr, lock, held } = managerHolding(first);
    (mgr as unknown as { holdOpen(v: object, id: string, n: string, t: string): void }).holdOpen(fakeVault(), 'tv-1', 'Clinic', 'org-1');
    expect(first.locked).toBe(true);
    expect(lock.releaseCloudLock).not.toHaveBeenCalled();
    expect([...held]).toEqual(['tv-1']);
  });
});
