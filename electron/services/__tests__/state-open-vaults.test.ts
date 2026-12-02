// @vitest-environment node
/** AppState keeps its open-vault registry in step with the single personal and team slots. */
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
  appSync: { deps: { onSlotChanged(lineageId: string | null): void } };
  teamVaultManager: { holdOpen(vault: object, id: string, name: string | null, teamId: string): void };
}

describe('AppState open vaults', () => {
  const state = AppState.getInstance();
  const probes = state as unknown as Probes;
  const team = { lock: () => undefined };

  it('the personal vault the sync slot holds and the open team vault are both in the registry', () => {
    probes.appSync.deps.onSlotChanged('lineage-1');
    probes.teamVaultManager.holdOpen(team, 'tv-1', 'Clinic', 'org-1');

    expect(state.openVaults.list().map((o) => [o.id, o.kind])).toEqual([['lineage-1', 'personal'], ['tv-1', 'team']]);
    expect(state.openVaults.get('lineage-1')?.vault).toBe(state.vault);
    expect(state.getActiveVault()).toBe(team);
  });

  it('personalLockReason reads and writes the personal vault\'s lock reason in the registry', () => {
    state.personalLockReason = 'open_elsewhere';
    expect(state.openVaults.lockReason('lineage-1')).toBe('open_elsewhere');
    expect(state.openVaults.lockReason('tv-1')).toBeNull();
    expect(state.personalLockReason).toBe('open_elsewhere');
  });

  it('an emptied slot and a closed team vault leave the registry empty, and the old accessors as before', () => {
    probes.appSync.deps.onSlotChanged(null);
    state.teamVaultManager.closeTeamVault();
    expect(state.openVaults.list()).toEqual([]);
    expect(state.getActiveVault()).toBe(state.vault);
    expect(state.personalLockReason).toBe('open_elsewhere');
    state.personalLockReason = null;
    expect(state.personalLockReason).toBeNull();
  });
});
