// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ConduitVault } from '../vault.js';

vi.mock('../team-crypto.js', () => ({
  loadPrivateKey: async () => Buffer.from('private'),
  derivePublicKey: () => Buffer.from('public'),
  generateVEK: () => Buffer.alloc(32),
  wrapVEK: () => ({}),
  unwrapVEK: () => Buffer.alloc(32, 7),
  identityPins: {},
}));

vi.mock('../../env-config.js', async (original) => ({ ...(await original<object>()), getDataDir: () => '/nowhere' }));

const made: { locked: boolean }[] = [];
vi.mock('../vault.js', () => ({
  ConduitVault: class {
    locked = false;
    constructor() {
      made.push(this);
    }
    exists = () => false;
    initializeWithKey = () => undefined;
    setTeamVaultId = () => undefined;
    setOnMutation = () => undefined;
    isUnlocked = () => !this.locked;
    lock = () => void (this.locked = true);
  },
}));

const syncsStarted: string[] = [];
vi.mock('../team-sync.js', () => ({
  TeamSyncService: class {
    start = (_v: unknown, _k: unknown, id: string) => void syncsStarted.push(id);
    stop = () => undefined;
    onMutation = () => undefined;
  },
}));

const { TeamVaultManager } = await import('../team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');

const asked: string[] = [];

/** A server that answers every step of the open; the lookup of the user's vault key waits for `gate`. */
function serverWaitingAt(gate: Promise<void>) {
  const single = (table: string) => async () => {
    asked.push(table);
    if (table === 'team_vaults') return { data: { id: 'tv-1', team_id: 'org-1', key_version: 1, name: 'Clinic' }, error: null };
    if (table === 'vault_key_wraps') return gate.then(() => ({ data: { ephemeral_public_key_b64: 'e', encrypted_vek_b64: 'v' }, error: null }));
    return { data: null, error: null };
  };
  return {
    from: (table: string) => {
      const rows = Promise.resolve({ data: [] });
      const chain = {
        select: () => chain,
        eq: () => chain,
        neq: () => chain,
        single: single(table),
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => rows.then(ok, fail),
      };
      return chain;
    },
  };
}

function manager(gate: Promise<void>) {
  const auth = {
    getDb: () => serverWaitingAt(gate),
    getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1' }, profile: { is_team_member: true } }),
  };
  const registry = new OpenVaultRegistry<ConduitVault>();
  const mgr = new TeamVaultManager(auth as never, registry);
  mgr.setVaultLockService({ holds: () => false, releaseCloudLock: async () => undefined } as never);
  return { mgr, registry };
}

describe('a team vault still opening when every vault locks', () => {
  it('fails, locks the vault it opened and never holds it or starts its sync', async () => {
    let release!: () => void;
    const { mgr, registry } = manager(new Promise<void>((resolve) => (release = resolve)));
    made.length = 0;
    syncsStarted.length = 0;
    asked.length = 0;
    const opening = mgr.openTeamVault('tv-1');
    await vi.waitFor(() => expect(asked).toContain('vault_key_wraps'));
    mgr.cancelOpening();
    release();
    await expect(opening).rejects.toThrow('The vault was locked before it finished opening.');
    expect(made[0].locked).toBe(true);
    expect(mgr.openVaultIds()).toEqual([]);
    expect(registry.list()).toEqual([]);
    expect(syncsStarted).toEqual([]);
  });

  it('an open that starts after the lock is not stopped by it', async () => {
    const { mgr } = manager(Promise.resolve());
    mgr.cancelOpening();
    made.length = 0;
    await mgr.openTeamVault('tv-1');
    expect(mgr.openVaultIds()).toEqual(['tv-1']);
    expect(made[0].locked).toBe(false);
  });
});
