// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { ConduitVault } from '../vault.js';
import { FakeKeysDb } from './team-keys-fake-db.js';

const { TeamVaultManager } = await import('../team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');

const vault = { lock: () => undefined } as unknown as ConduitVault;
let server: FakeKeysDb;
let registry: InstanceType<typeof OpenVaultRegistry<ConduitVault>>;
let manager: InstanceType<typeof TeamVaultManager>;

beforeEach(() => {
  server = new FakeKeysDb();
  registry = new OpenVaultRegistry<ConduitVault>();
  manager = new TeamVaultManager({ getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1' } }), getDb: () => server.db() } as never, registry);
  (manager as unknown as { holdOpen(v: ConduitVault, id: string, name: string, teamId: string): void }).holdOpen(vault, 'tv-1', 'Clinic', 't1');
});

describe('renaming a team vault', () => {
  it('names the vault on the server and here', async () => {
    server.add('team_vaults', { id: 'tv-1', team_id: 't1', name: 'Clinic' });
    await manager.renameTeamVault('tv-1', '  Lab ');
    expect(server.rows('team_vaults')).toMatchObject([{ name: 'Lab' }]);
    expect(registry.get('tv-1')?.name).toBe('Lab');
  });

  it('fails when the server changed no vault, also for an admin of the vault, and keeps the name here', async () => {
    server.add('team_vault_members', { team_vault_id: 'tv-1', user_id: 'u1', role: 'admin' });
    await expect(manager.renameTeamVault('tv-1', 'Lab')).rejects.toThrow('Only an admin of the team can rename this vault.');
    expect(registry.get('tv-1')?.name).toBe('Clinic');
  });
});
