// @vitest-environment node
/** The renderer reads the open-vault registry: ids, kinds, names and lock reasons, never the vaults. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const { listOpenVaults } = await import('../open-vaults.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');

describe('open vaults list', () => {
  it('reports every open vault in the order opened, without the vault itself', () => {
    const registry = new OpenVaultRegistry<{ secret: string }>();
    registry.open({ id: 'lineage-1', kind: 'personal', vault: { secret: 'k1' }, lockReason: 'open_elsewhere' });
    registry.open({ id: 'tv-1', kind: 'team', vault: { secret: 'k2' }, name: 'Birchwood Clinic', teamId: 'org-1' });

    expect(listOpenVaults(registry)).toEqual([
      { id: 'lineage-1', kind: 'personal', name: null, teamId: null, lockReason: 'open_elsewhere' },
      { id: 'tv-1', kind: 'team', name: 'Birchwood Clinic', teamId: 'org-1', lockReason: null },
    ]);
  });

  it('reports nothing when no vault is open', () => {
    expect(listOpenVaults(new OpenVaultRegistry())).toEqual([]);
  });
});
