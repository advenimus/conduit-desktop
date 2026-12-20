// @vitest-environment node
/**
 * Which open vaults have automatic unlock "on". The single-vault rule pinned here before (the
 * status describes the one vault in front: off while a team vault is in front) is gone: the status
 * lists every unlocked open personal vault with a saved unlock, and each screen reads its own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WORK = '/vaults/Work.conduit';
const entries = new Set<string>();

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, app: { getPath: () => '/tmp' } }));
vi.mock('../settings.js', () => ({
  readSettings: () => ({ startup_vault: { kind: 'personal', path: WORK, lineageId: 'L1' } }),
  writeSettings: () => undefined,
  updateRecentVaults: () => undefined,
}));
vi.mock('../../services/vault/auto-unlock-electron.js', () => ({
  getAutoUnlockStore: () => ({
    status: async () => ({ usable: true, reason: 'ok', backend: 'keychain', storeName: 'system keychain' }),
    hasEntry: (l: string) => entries.has(l),
  }),
}));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { buildStartupStatus } = await import('../startup-vault.js');

function state(held: { lineageId: string; path: string; unlocked: boolean }[]) {
  return {
    appSync: {
      lineageForPath: async () => 'L1',
      heldVaults: () => held.map((h) => ({ lineageId: h.lineageId, path: h.path, vault: { isUnlocked: () => h.unlocked } })),
    },
  } as never;
}

const work = (unlocked = true) => ({ lineageId: 'L1', path: WORK, unlocked });
const home = { lineageId: 'L2', path: '/vaults/Home.conduit', unlocked: true };

beforeEach(() => {
  entries.clear();
  entries.add('L1');
});

describe('automatic unlock status', () => {
  it('is on for the saved startup vault while it is open and unlocked, whichever vault is in front', async () => {
    expect(await buildStartupStatus(state([home, work()]))).toMatchObject({ savedPaths: [WORK], onVaultIds: ['L1'] });
  });

  it('is off for another vault, a locked vault, or with nothing saved', async () => {
    expect((await buildStartupStatus(state([home]))).onVaultIds).toEqual([]);
    expect((await buildStartupStatus(state([work(false)]))).onVaultIds).toEqual([]);
    entries.clear();
    expect(await buildStartupStatus(state([work()]))).toMatchObject({ savedPaths: [], onVaultIds: [] });
  });

  it('no longer reports the single form of the startup vault', async () => {
    const status = await buildStartupStatus(state([work()]));
    expect(Object.keys(status)).not.toContain('startupVault');
    expect(Object.keys(status)).not.toContain('savedPath');
    expect(Object.keys(status)).not.toContain('currentOn');
  });
});
