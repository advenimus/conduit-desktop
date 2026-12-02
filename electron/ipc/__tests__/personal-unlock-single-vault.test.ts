// @vitest-environment node
/**
 * Characterisation: which vault a typed or Touch ID unlock opens today, and what the shared
 * unlock tail resets. Tests under "single-vault rule" describe behaviour the multi-vault work
 * changes on purpose; the rest must keep passing for the one-vault case.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const lastContext: unknown[][] = [];

vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) } }));
vi.mock('../../services/vault/biometric.js', () => ({
  getBiometricService: () => ({
    isAvailable: () => true,
    isEnabledForVault: () => true,
    retrievePassword: async () => 'touch-id-password',
    storePassword: async () => undefined,
    removePassword: () => undefined,
  }),
  moveKey: () => undefined,
  vaultLineageToKey: (l: string) => `lineage:${l}`,
  vaultPathToKey: (p: string) => `path:${p}`,
}));
vi.mock('../settings.js', () => ({
  readSettings: () => ({}),
  writeSettings: () => undefined,
  updateRecentVaults: () => undefined,
  updateLastVaultContext: (...args: unknown[]) => void lastContext.push(args),
}));
vi.mock('../../services/vault/migration.js', () => ({ migrateToConduit: () => undefined }));

const opened: { path: string; password: string; source: string }[] = [];
const teamVault = { name: 'team' };
const personalVault = {
  name: 'personal',
  getVaultId: () => 'vault-id',
  isCloudSyncEnabled: () => false,
  setOnMutation: () => undefined,
  isUnlocked: () => false,
  exists: () => true,
};
const fakeState = {
  currentVaultPath: '/vaults/Work.conduit',
  personalLockReason: 'open_elsewhere' as string | null,
  currentMasterPassword: null as string | null,
  vaultWatcher: null,
  vault: personalVault,
  teamOpen: false,
  teamVaultManager: {
    getActiveVault: () => (fakeState.teamOpen ? teamVault : null),
    getActiveVaultId: () => (fakeState.teamOpen ? 'tv-1' : null),
    closeTeamVault: () => void (fakeState.teamOpen = false),
  },
  closedSessionsOf: [] as unknown[],
  closeSessionsOf: async (locked: unknown) => void fakeState.closedSessionsOf.push(locked),
  getActiveVault: () => (fakeState.teamOpen ? teamVault : personalVault),
  chatStore: { exists: () => true, unlock: () => undefined },
  authService: { getAuthState: () => ({ isAuthenticated: false, user: null }) },
  cloudSync: { getState: () => ({ enabled: false }), disable: () => undefined },
  localBackup: { getState: () => ({ enabled: false }), disable: () => undefined },
  appSync: {
    openPersonalVault: async (req: { path: string; password: string; source: string }) => {
      opened.push({ path: req.path, password: req.password, source: req.source });
      return { lineageId: 'L1', shared: false, engine: true };
    },
    isEngineManaged: () => true,
    snapshotForBackup: async () => undefined,
    lineageForPath: async () => 'L1',
    currentLineageId: () => 'L1',
    hasSession: () => false,
  },
  switchVault: (p: string) => void (fakeState.currentVaultPath = p),
};
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => fakeState } }));

const { registerPersonalUnlockHandlers } = await import('../vault-unlock.js');
const { registerBiometricHandlers } = await import('../biometric.js');

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

beforeEach(() => {
  silenceConsole();
  handlers.clear();
  opened.length = 0;
  lastContext.length = 0;
  fakeState.personalLockReason = 'open_elsewhere';
  fakeState.currentMasterPassword = null;
  fakeState.teamOpen = false;
  fakeState.closedSessionsOf = [];
  registerPersonalUnlockHandlers(fakeState as never);
  registerBiometricHandlers();
});

describe('personal unlock', () => {
  it('a typed unlock opens the selected vault file, clears the lock reason and remembers the personal vault', async () => {
    await call('vault_unlock', { masterPassword: 'typed' });
    expect(opened).toEqual([{ path: '/vaults/Work.conduit', password: 'typed', source: 'vault_unlock' }]);
    expect(fakeState.personalLockReason).toBeNull();
    expect(fakeState.currentMasterPassword).toBe('typed');
    expect(lastContext).toEqual([['personal']]);
  });

  it('Touch ID opens the same selected vault file with the stored password', async () => {
    await call('biometric_unlock', {});
    expect(opened).toEqual([{ path: '/vaults/Work.conduit', password: 'touch-id-password', source: 'biometric_unlock' }]);
    expect(fakeState.personalLockReason).toBeNull();
  });
});

describe('until the window shows several vaults, a personal unlock replaces an open team vault', () => {
  it('a personal unlock closes an open team vault and its sessions, so the unlocked personal vault is the active vault', async () => {
    fakeState.teamOpen = true;
    await call('vault_unlock', { masterPassword: 'typed' });
    expect(opened).toHaveLength(1);
    expect(fakeState.teamOpen).toBe(false);
    expect(fakeState.closedSessionsOf).toEqual([[{ kind: 'team', vaultId: 'tv-1' }]]);
    expect(fakeState.getActiveVault()).toBe(personalVault);
  });

  it('choosing another personal vault file closes an open team vault before the unlock prompt shows', async () => {
    fakeState.teamOpen = true;
    await call('vault_open', { filePath: '/vaults/Other.conduit' });
    expect(fakeState.teamOpen).toBe(false);
    fakeState.currentVaultPath = '/vaults/Work.conduit';
  });

  it('a refused personal unlock leaves the open team vault open', async () => {
    fakeState.teamOpen = true;
    const open = fakeState.appSync.openPersonalVault;
    fakeState.appSync.openPersonalVault = async () => {
      throw new Error('Invalid master password');
    };
    try {
      await expect(call('vault_unlock', { masterPassword: 'wrong' })).rejects.toThrow('Invalid master password');
      expect(fakeState.teamOpen).toBe(true);
    } finally {
      fakeState.appSync.openPersonalVault = open;
    }
  });
});
