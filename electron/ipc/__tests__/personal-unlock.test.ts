// @vitest-environment node
/**
 * Which vault a typed or Touch ID unlock opens, and what the shared unlock tail sets up. Every
 * unlock names the vault file it opens; the single-vault rule pinned here before (an unlock opens
 * the one selected vault file) is gone.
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
const personalVault = {
  name: 'personal',
  getVaultId: () => 'vault-id',
  isCloudSyncEnabled: () => false,
  setOnMutation: () => undefined,
  isUnlocked: () => false,
  exists: () => true,
};
const slot = {
  currentMasterPassword: null as string | null,
  vaultWatcher: null,
  cloudSync: { getState: () => ({ enabled: false }), disable: () => undefined },
  localBackup: { getState: () => ({ enabled: false }), disable: () => undefined },
};
const fakeState = {
  held: [] as { lineageId: string; vault: typeof personalVault; path: string }[],
  shown: null as string | null,
  chatStoreVault: null as unknown,
  teamOpen: false,
  teamVaultManager: {
    closeTeamVault: () => void (fakeState.teamOpen = false),
  },
  openVaults: { get: (id: string) => (fakeState.held.some((h) => h.lineageId === id) ? { kind: 'personal' as const } : null) },
  backupSlotOf: () => slot,
  closedSessionsOf: [] as unknown[],
  closeSessionsOf: async (locked: unknown) => void fakeState.closedSessionsOf.push(locked),
  chatStore: { exists: () => true, unlock: () => undefined },
  authService: { getAuthState: () => ({ isAuthenticated: false, user: null }) },
  appSync: {
    openPersonalVault: async (req: { path: string; password: string; source: string }) => {
      opened.push({ path: req.path, password: req.password, source: req.source });
      fakeState.held = [{ lineageId: 'L1', vault: personalVault, path: req.path }];
      return { lineageId: 'L1', shared: false, engine: true };
    },
    heldVaults: () => fakeState.held,
    heldForPath: (p: string) => fakeState.held.find((h) => h.path === p) ?? null,
    isEngineManaged: () => true,
    snapshotForBackup: async () => undefined,
    lineageForPath: async () => 'L1',
    hasSession: () => false,
  },
  selectVaultFile: (p: string) => {
    fakeState.shown = p;
    return { filePath: p, open: false };
  },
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
  slot.currentMasterPassword = null;
  fakeState.held = [];
  fakeState.chatStoreVault = null;
  fakeState.teamOpen = false;
  fakeState.closedSessionsOf = [];
  registerPersonalUnlockHandlers(fakeState as never);
  registerBiometricHandlers();
});

describe('personal unlock', () => {
  it('a typed unlock opens the vault file it names, holds its password for its backups, and remembers the personal vault', async () => {
    await call('vault_unlock', { filePath: '/vaults/Work.conduit', masterPassword: 'typed' });
    expect(opened).toEqual([{ path: '/vaults/Work.conduit', password: 'typed', source: 'vault_unlock' }]);
    expect(slot.currentMasterPassword).toBe('typed');
    expect(fakeState.chatStoreVault).toBe(personalVault);
    expect(lastContext).toEqual([['personal']]);
  });

  it('Touch ID opens the vault file it names with the stored password', async () => {
    await call('biometric_unlock', { vaultPath: '/vaults/Work.conduit' });
    expect(opened).toEqual([{ path: '/vaults/Work.conduit', password: 'touch-id-password', source: 'biometric_unlock' }]);
  });

  it('an unlock that names no vault file opens nothing', async () => {
    await expect(call('vault_unlock', { masterPassword: 'typed' })).rejects.toThrow('Choose a vault file first');
    await expect(call('vault_initialize', { masterPassword: 'typed' })).rejects.toThrow('Choose a vault file first');
    await expect(call('biometric_unlock', {})).rejects.toThrow('Choose a vault file first');
    expect(opened).toEqual([]);
  });
});

describe('personal and team vaults open together: a personal unlock never closes a team vault', () => {
  it('a personal unlock leaves an open team vault and its sessions open', async () => {
    fakeState.teamOpen = true;
    await call('vault_unlock', { filePath: '/vaults/Work.conduit', masterPassword: 'typed' });
    expect(opened).toHaveLength(1);
    expect(fakeState.teamOpen).toBe(true);
    expect(fakeState.closedSessionsOf).toEqual([]);
  });

  it('choosing another personal vault file leaves an open team vault open', async () => {
    fakeState.teamOpen = true;
    await call('vault_open', { filePath: '/vaults/Other.conduit' });
    expect(fakeState.shown).toBe('/vaults/Other.conduit');
    expect(fakeState.teamOpen).toBe(true);
    expect(fakeState.closedSessionsOf).toEqual([]);
  });

  it('a refused personal unlock leaves the open team vault open', async () => {
    fakeState.teamOpen = true;
    const open = fakeState.appSync.openPersonalVault;
    fakeState.appSync.openPersonalVault = async () => {
      throw new Error('Invalid master password');
    };
    try {
      await expect(call('vault_unlock', { filePath: '/vaults/Work.conduit', masterPassword: 'wrong' })).rejects.toThrow('Invalid master password');
      expect(fakeState.teamOpen).toBe(true);
    } finally {
      fakeState.appSync.openPersonalVault = open;
    }
  });
});
