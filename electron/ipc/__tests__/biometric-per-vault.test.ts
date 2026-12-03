// @vitest-environment node
/** Touch ID with several vaults: it opens the vault it was set up for and no other. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const WORK = '/vaults/Work.conduit';
const HOME = '/vaults/Home.conduit';
const LINEAGE: Record<string, string> = { [WORK]: 'L1', [HOME]: 'L2' };

const stored = new Map<string, string>();
const prompts: string[] = [];
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) } }));
vi.mock('../../services/vault/biometric.js', () => ({
  getBiometricService: () => ({
    isAvailable: () => true,
    isEnabledForVault: (key: string) => stored.has(key),
    retrievePassword: async (key: string) => {
      prompts.push(key);
      const pw = stored.get(key);
      if (pw === undefined) throw new Error('No password stored for this vault');
      return pw;
    },
    storePassword: async (key: string, pw: string) => void stored.set(key, pw),
    removePassword: (key: string) => void stored.delete(key),
  }),
  moveKey: () => undefined,
  vaultLineageToKey: (l: string) => `lineage:${l}`,
  vaultPathToKey: (p: string) => `path:${p}`,
}));
vi.mock('../settings.js', () => ({ readSettings: () => ({}), writeSettings: () => undefined }));

const opened: { path: string; password: string }[] = [];
const vaultObject = { isUnlocked: () => fakeState.unlocked };
const fakeState = {
  currentVaultPath: WORK,
  unlocked: false,
  vault: vaultObject,
  backupVault: vaultObject as unknown,
  currentMasterPassword: null as string | null,
  appSync: {
    lineageForPath: async (p: string) => LINEAGE[p] ?? null,
    currentLineageId: () => LINEAGE[fakeState.currentVaultPath] ?? null,
  },
};
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => fakeState } }));
vi.mock('../vault-unlock.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../vault-unlock.js')>()),
  openPersonalAndFinish: async (_s: unknown, req: { path: string; password: string }) => {
    opened.push({ path: req.path, password: req.password });
    return { lineageId: LINEAGE[req.path], shared: false, engine: false };
  },
}));

const { registerBiometricHandlers } = await import('../biometric.js');
const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

beforeEach(() => {
  silenceConsole();
  handlers.clear();
  registerBiometricHandlers();
  stored.clear();
  stored.set('lineage:L1', 'work-pw');
  prompts.length = 0;
  opened.length = 0;
  fakeState.currentVaultPath = WORK;
  fakeState.unlocked = false;
  fakeState.backupVault = vaultObject;
  fakeState.currentMasterPassword = null;
});

describe('Touch ID per vault', () => {
  it('opens the vault it was set up for with that vault\'s password', async () => {
    await call('biometric_unlock', { vaultPath: WORK });
    expect(prompts).toEqual(['lineage:L1']);
    expect(opened).toEqual([{ path: WORK, password: 'work-pw' }]);
  });

  it('never opens another vault: a vault with no Touch ID entry opens nothing', async () => {
    fakeState.currentVaultPath = HOME;
    await expect(call('biometric_unlock', { vaultPath: HOME })).rejects.toThrow('No password stored');
    expect(prompts).not.toContain('lineage:L1');
    expect(opened).toEqual([]);
  });

  it('refuses a request for a vault that is not the one selected, before any prompt', async () => {
    fakeState.currentVaultPath = HOME;
    await expect(call('biometric_unlock', { vaultPath: WORK })).rejects.toThrow('no longer selected');
    expect(prompts).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('setting it up stores the selected vault\'s own password, and never another vault\'s', async () => {
    fakeState.currentVaultPath = HOME;
    fakeState.unlocked = true;
    fakeState.currentMasterPassword = 'home-pw';
    await call('biometric_enable');
    expect(stored.get('lineage:L2')).toBe('home-pw');
    stored.delete('lineage:L2');
    fakeState.backupVault = { another: 'vault' };
    await expect(call('biometric_enable')).rejects.toThrow('Unlock this vault again');
    expect(stored.has('lineage:L2')).toBe(false);
  });
});
