// @vitest-environment node
/** Renaming a personal vault: its file moves, and the settings that name the file follow it, and it is the last one used. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { silenceConsole } from './sync-fakes.js';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const dataDir = vi.hoisted(() => ({ current: '' }));
const opened = vi.hoisted(() => [] as { path: string; source: string }[]);
const wireBackupServices = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-rename-test' },
  dialog: {},
  shell: {},
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../vault-wiring.js', () => ({ wireBackupServices }));
vi.mock('../vault-unlock.js', () => ({
  openPersonalAndFinish: async (_state: unknown, req: { path: string; source: string }) => void opened.push({ path: req.path, source: req.source }),
  requireMasterPassword: () => '',
  requireNewMasterPassword: () => '',
}));
vi.mock('../vault-trust.js', () => ({ endTrustBy: async () => undefined }));
vi.mock('../biometric-lineage.js', () => ({}));
vi.mock('../auto-unlock-lifecycle.js', () => ({}));
vi.mock('../startup-vault.js', () => ({}));
vi.mock('../../services/memory/memory-key-change.js', () => ({}));
vi.mock('../personal-target.js', () => ({
  NOT_PERSONAL_MESSAGE: 'not personal',
  unlockedPersonalTarget: () => ({ lineageId: 'L1', path: fileOf('Work'), vault }),
}));

const fileOf = (name: string) => path.join(dataDir.current, `${name}.conduit`);
const vault = { setOnMutation: vi.fn(), rebindSharedPath: vi.fn() };
const appSync = {
  isEngineManaged: vi.fn(() => false),
  lockVault: vi.fn(async () => undefined),
  renameShared: vi.fn(async (_id: string, fileName: string) => path.join(dataDir.current, fileName)),
};
const state = { appSync, backupSlotOf: () => ({ currentMasterPassword: 'held for this test' }), stopBackupsOf: vi.fn() };

const { registerVaultManageHandlers } = await import('../vault-manage.js');
const { readSettings, writeSettings } = await import('../settings.js');
const rename = (newName: string) => handlers.get('vault_rename')!(null, { vaultId: 'L1', newName });
const files = () => fs.readdirSync(dataDir.current).filter((name) => name.includes('.conduit')).sort();

beforeEach(() => {
  silenceConsole();
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-rename-'));
  opened.length = 0;
  vi.clearAllMocks();
  registerVaultManageHandlers(state as never);
  for (const suffix of ['', '-wal']) fs.writeFileSync(fileOf('Work') + suffix, `work${suffix}`);
  writeSettings({ ...readSettings(), recent_vaults: [fileOf('Home'), fileOf('Work')], last_vault_path: fileOf('Home') });
});

afterEach(() => fs.rmSync(dataDir.current, { recursive: true, force: true }));

const named = () => {
  const { recent_vaults, last_vault_path } = readSettings();
  return { recent_vaults, last_vault_path };
};

describe('renaming a vault', () => {
  it('opened in place moves its files, opens the new one, and the settings name that one', async () => {
    expect(await rename('Clinic')).toBe(fileOf('Clinic'));
    expect(files()).toEqual(['Clinic.conduit', 'Clinic.conduit-wal']);
    expect(fs.readFileSync(fileOf('Clinic'), 'utf-8')).toBe('work');
    expect(appSync.lockVault).toHaveBeenCalledWith('L1');
    expect(opened).toEqual([{ path: fileOf('Clinic'), source: 'vault_rename' }]);
    expect(named()).toEqual({ recent_vaults: [fileOf('Home'), fileOf('Clinic')], last_vault_path: fileOf('Clinic') });
  });

  it('kept in sync renames its shared file and stays open, and its backups and the settings name the new one', async () => {
    appSync.isEngineManaged.mockReturnValueOnce(true);
    expect(await rename('Clinic')).toBe(fileOf('Clinic'));
    expect(appSync.renameShared).toHaveBeenCalledWith('L1', 'Clinic.conduit');
    expect(vault.rebindSharedPath).toHaveBeenCalledWith(fileOf('Clinic'));
    expect(wireBackupServices).toHaveBeenCalledWith(state, { lineageId: 'L1', path: fileOf('Clinic'), vault }, 'held for this test');
    expect(opened).toEqual([]);
    expect(named()).toEqual({ recent_vaults: [fileOf('Home'), fileOf('Clinic')], last_vault_path: fileOf('Clinic') });
  });

  it('to the name of a file that is there changes nothing', async () => {
    fs.writeFileSync(fileOf('Clinic'), 'another vault');
    await expect(rename('Clinic')).rejects.toThrow('already exists');
    expect(files()).toEqual(['Clinic.conduit', 'Work.conduit', 'Work.conduit-wal']);
    expect(named()).toEqual({ recent_vaults: [fileOf('Home'), fileOf('Work')], last_vault_path: fileOf('Home') });
  });
});
