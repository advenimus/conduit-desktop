// @vitest-environment node
/**
 * With several vaults open, turning on Touch ID or automatic unlock for the vault a call names
 * seals that vault's own master password, never the password of the vault unlocked last.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const sealed = new Map<string, string>();
const touchId = new Map<string, string>();
let settings: Record<string, unknown> = {};

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
}));
vi.mock('../settings.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../settings.js')>()),
  readSettings: () => settings,
  writeSettings: (s: Record<string, unknown>) => {
    settings = s;
  },
  updateRecentVaults: () => undefined,
}));
vi.mock('../../services/vault/auto-unlock-electron.js', () => ({
  getAutoUnlockStore: () => ({
    status: async () => ({ usable: true, reason: 'ok', backend: 'keychain', storeName: 'system keychain' }),
    sealPassword: async (lineageId: string, _user: string | null, password: string) => {
      sealed.set(lineageId, password);
      return { ok: true };
    },
    hasEntry: (l: string) => sealed.has(l),
  }),
}));
vi.mock('../../services/vault/biometric.js', () => ({
  getBiometricService: () => ({
    isEnabledForVault: (key: string) => touchId.has(key),
    storePassword: async (key: string, pw: string) => void touchId.set(key, pw),
    authenticate: async () => true,
  }),
  moveKey: () => undefined,
  vaultLineageToKey: (l: string) => `lineage:${l}`,
  vaultPathToKey: (p: string) => `path:${p}`,
}));

const { AppState } = await import('../../services/state.js');
const { registerStartupVaultHandlers } = await import('../startup-vault.js');
const { registerBiometricHandlers } = await import('../biometric.js');

type Vault = Parameters<ReturnType<typeof AppState.getInstance>['backupSlotOf']>[0];
const LINEAGE: Record<string, string> = { '/vaults/A.conduit': 'lineage-A', '/vaults/B.conduit': 'lineage-B' };
const fakeVault = (name: string) => ({ name, isUnlocked: () => true, lock: () => undefined, getFilePath: () => `/vaults/${name}.conduit` }) as unknown as Vault;
const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

const state = AppState.getInstance();
const a = fakeVault('A');
const b = fakeVault('B');

beforeEach(() => {
  silenceConsole();
  handlers.clear();
  sealed.clear();
  touchId.clear();
  settings = {};
  vi.spyOn(state.appSync, 'heldVaults').mockReturnValue([
    { lineageId: 'lineage-A', vault: a, path: '/vaults/A.conduit' },
    { lineageId: 'lineage-B', vault: b, path: '/vaults/B.conduit' },
  ] as never);
  vi.spyOn(state.appSync, 'lineageForPath').mockImplementation(async (p: string) => LINEAGE[p] ?? null);
  registerStartupVaultHandlers();
  registerBiometricHandlers();
  // Unlock A, then B: B is the vault unlocked last, and in front.
  state.openVaults.open({ id: 'lineage-A', kind: 'personal', vault: a });
  state.backupSlotOf(a).currentMasterPassword = 'pw-a';
  state.openVaults.open({ id: 'lineage-B', kind: 'personal', vault: b });
  state.backupSlotOf(b).currentMasterPassword = 'pw-b';
});

afterEach(() => {
  state.openVaults.close('lineage-A');
  state.openVaults.close('lineage-B');
  state.stopBackupsOf(a);
  state.stopBackupsOf(b);
  vi.restoreAllMocks();
});

describe('sealing a password with several vaults open', () => {
  it('automatic unlock for the vault named seals its own password, not that of the vault in front or unlocked last', async () => {
    await call('auto_unlock_enable', { vaultId: 'lineage-A', proof: { kind: 'password', password: 'pw-a' } });
    expect(Object.fromEntries(sealed)).toEqual({ 'lineage-A': 'pw-a' });
    await expect(call('auto_unlock_enable', { vaultId: 'lineage-A', proof: { kind: 'password', password: 'pw-b' } })).rejects.toThrow("That password didn't work.");
  });

  it('Touch ID for the vault named stores its own password, not that of the vault in front or unlocked last', async () => {
    await call('biometric_enable', { vaultId: 'lineage-A' });
    expect(Object.fromEntries(touchId)).toEqual({ 'lineage:lineage-A': 'pw-a' });
  });

  it('turning either on with no vault named seals nothing', async () => {
    await expect(call('auto_unlock_enable', { proof: { kind: 'password', password: 'pw-b' } })).rejects.toThrow('Unlock a personal vault first.');
    await expect(call('biometric_enable')).rejects.toThrow('Open a vault first.');
    expect([sealed.size, touchId.size]).toEqual([0, 0]);
  });
});
