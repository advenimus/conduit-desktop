// @vitest-environment node
/**
 * Characterisation: whether the automatic unlock is "on" for the vault in front of the user.
 * The test under "single-vault rule" describes behaviour the multi-vault work changes on purpose.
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

function state(opts: { personalUnlocked: boolean; teamOpen: boolean; path?: string; lineage?: string }) {
  return {
    currentVaultPath: opts.path ?? WORK,
    vault: { isUnlocked: () => opts.personalUnlocked },
    teamVaultManager: { getActiveVault: () => (opts.teamOpen ? {} : null) },
    appSync: { lineageForPath: async () => 'L1', currentLineageId: () => opts.lineage ?? 'L1' },
  } as never;
}

beforeEach(() => {
  entries.clear();
  entries.add('L1');
});

describe('automatic unlock status', () => {
  it('is on while the saved startup vault is the unlocked personal vault', async () => {
    expect(await buildStartupStatus(state({ personalUnlocked: true, teamOpen: false }))).toMatchObject({ savedPath: WORK, currentOn: true });
  });

  it('is off for another vault, a locked vault, or with nothing saved', async () => {
    expect((await buildStartupStatus(state({ personalUnlocked: true, teamOpen: false, lineage: 'L2' }))).currentOn).toBe(false);
    expect((await buildStartupStatus(state({ personalUnlocked: false, teamOpen: false }))).currentOn).toBe(false);
    entries.clear();
    expect(await buildStartupStatus(state({ personalUnlocked: true, teamOpen: false }))).toMatchObject({ savedPath: null, currentOn: false });
  });
});

describe('single-vault rule: the status describes the one vault in front of the user (changes when several vaults can be open)', () => {
  it('is off while a team vault is open, even with the saved personal vault unlocked behind it', async () => {
    expect(await buildStartupStatus(state({ personalUnlocked: true, teamOpen: true }))).toMatchObject({ savedPath: WORK, currentOn: false });
  });
});
