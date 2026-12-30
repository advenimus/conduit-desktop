// @vitest-environment node
/** The renderer reads the open-vault registry: ids, kinds, names and lock reasons, never the vaults. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

const { listOpenVaults, openVaultsReport, pushOpenVaults, OPEN_VAULTS_CHANGED_EVENT } = await import('../open-vaults.js');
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

function vaultAt(path: string) {
  return { getFilePath: () => path, secret: 'key' };
}

describe('open vaults report', () => {
  it('names the vault in front, gives each personal vault its file, and names each vault as agents and approval questions do', () => {
    const registry = new OpenVaultRegistry<ReturnType<typeof vaultAt>>();
    registry.open({ id: 'lineage-1', kind: 'personal', vault: vaultAt('/v/Work.conduit') });
    registry.open({ id: 'tv-1', kind: 'team', vault: vaultAt('/data/team-vaults/tv-1.conduit'), name: 'Clinic', teamId: 'org-1' });
    registry.activate('lineage-1');
    expect(openVaultsReport(registry)).toEqual({
      activeId: 'lineage-1',
      vaults: [
        { id: 'lineage-1', kind: 'personal', name: null, teamId: null, lockReason: null, path: '/v/Work.conduit', displayName: 'Work' },
        { id: 'tv-1', kind: 'team', name: 'Clinic', teamId: 'org-1', lockReason: null, path: null, displayName: 'Clinic' },
      ],
    });
  });

  it('tells the window after every change: opens, closes, lock reasons and the vault in front', () => {
    const registry = new OpenVaultRegistry<ReturnType<typeof vaultAt>>();
    const sent: unknown[] = [];
    pushOpenVaults(registry, (channel, payload) => sent.push([channel, payload]));
    registry.open({ id: 'lineage-1', kind: 'personal', vault: vaultAt('/v/A.conduit') });
    registry.setLockReason('lineage-1', 'open_elsewhere');
    registry.close('lineage-1');
    expect(sent).toEqual([
      [OPEN_VAULTS_CHANGED_EVENT, { activeId: 'lineage-1', vaults: [expect.objectContaining({ id: 'lineage-1', lockReason: null })] }],
      [OPEN_VAULTS_CHANGED_EVENT, { activeId: 'lineage-1', vaults: [expect.objectContaining({ id: 'lineage-1', lockReason: 'open_elsewhere' })] }],
      [OPEN_VAULTS_CHANGED_EVENT, { activeId: null, vaults: [] }],
    ]);
  });
});
