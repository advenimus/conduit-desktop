// @vitest-environment node
/** AppState keeps its open-vault registry in step with the personal vaults the sync manager holds and the open team vaults. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-open-vaults-'));

vi.mock('electron', () => ({
  app: { getPath: () => dataRoot, isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
}));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({}), writeSettings: () => undefined }));

const env = await import('../env-config.js');
env.setDataRoot(dataRoot);
const { AppState } = await import('../state.js');

afterAll(() => fs.rmSync(dataRoot, { recursive: true, force: true }));

interface Probes {
  appSync: { deps: { onHeldChanged(lineageId: string, held: { vault: object; path: string } | null): void } };
  teamVaultManager: { holdOpen(vault: object, id: string, name: string | null, teamId: string): void };
}

describe('AppState open vaults', () => {
  const state = AppState.getInstance();
  const probes = state as unknown as Probes;
  const team = { lock: () => undefined };
  const mine = { lock: () => undefined, getFilePath: () => '/v/Mine.conduit' };
  const other = { lock: () => undefined, getFilePath: () => '/v/Other.conduit' };

  it('every personal vault the sync manager holds and the open team vault are in the registry; the last opened is in front', () => {
    probes.appSync.deps.onHeldChanged('lineage-1', { vault: mine, path: '/v/Mine.conduit' });
    probes.appSync.deps.onHeldChanged('lineage-2', { vault: other, path: '/v/Other.conduit' });
    probes.teamVaultManager.holdOpen(team, 'tv-1', 'Clinic', 'org-1');

    expect(state.openVaults.list().map((o) => [o.id, o.kind])).toEqual([['lineage-1', 'personal'], ['lineage-2', 'personal'], ['tv-1', 'team']]);
    expect(state.openVaults.get('lineage-1')?.vault).toBe(mine);
    expect(state.openVaults.get('lineage-2')?.vault).toBe(other);
    expect(state.openVaults.activeId()).toBe('tv-1');
  });

  it('a soft-lock reason lands on the vault it names only', () => {
    state.setPersonalLockReasonOf(other, 'not_owner');
    expect(state.openVaults.lockReason('lineage-2')).toBe('not_owner');
    expect(state.openVaults.lockReason('lineage-1')).toBeNull();
    expect(state.openVaults.lockReason('tv-1')).toBeNull();
    state.setPersonalLockReasonOf(other, null);
  });

  it('when the vault in front closes, the vault in front before it comes back', () => {
    state.selectOpenVault('lineage-1');
    state.selectOpenVault('tv-1');
    state.teamVaultManager.closeTeamVault('tv-1');
    expect(state.openVaults.activeId()).toBe('lineage-1');
    probes.teamVaultManager.holdOpen(team, 'tv-1', 'Clinic', 'org-1');
    expect(state.openVaults.activeId()).toBe('tv-1');
  });

  it('a vault file chosen for its unlock screen stays in front of the window when another vault closes', () => {
    state.openVaults.activate(null);
    state.teamVaultManager.closeTeamVault('tv-1');
    expect(state.openVaults.activeId()).toBeNull();
  });

  it('vaults that leave leave the registry empty', () => {
    probes.appSync.deps.onHeldChanged('lineage-1', null);
    probes.appSync.deps.onHeldChanged('lineage-2', null);
    expect(state.openVaults.list()).toEqual([]);
    expect(state.openVaults.activeId()).toBeNull();
  });
});
