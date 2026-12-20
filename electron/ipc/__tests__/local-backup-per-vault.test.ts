// @vitest-environment node
/**
 * Local backup is set per vault. The older computer-wide setting moves, once, to every vault that
 * was backing up under it: turning backup off for one vault never stops another vault's backups.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_BACKUP_OFF, readLocalBackupSettings, vaultBackupOf, withVaultBackup, type LocalBackupSettings } from '../local-backup-settings.js';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-backup-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const settings = await import('../settings.js');
const store = await import('../local-backup-store.js');
settings.registerSettingsHandlers();

const OLD_ON = {
  local_backup_enabled: true,
  local_backup_path: '/backups',
  local_backup_retention_days: 14,
  recent_vaults: ['/vaults/Work.conduit', '/vaults/Lab.conduit'],
  last_vault_path: '/vaults/Home.conduit',
  startup_vault: [{ kind: 'personal', path: '/vaults/Clinic.conduit', lineageId: 'lin-clinic' }],
};

function writeRaw(raw: Record<string, unknown>): void {
  fs.writeFileSync(settings.settingsPath(), JSON.stringify(raw), 'utf-8');
}

function readRaw(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(settings.settingsPath(), 'utf-8')) as Record<string, unknown>;
}

const noBackups = { hasBackupsIn: () => false };

function target(lineageId: string, file: string, vaultId = `vid-${lineageId}`) {
  return { lineageId, path: file, vault: { getVaultId: () => vaultId } as never };
}

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-backup-per-vault-'));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the migration of the computer-wide setting', () => {
  it('keeps the old folder and retention, with every vault file the computer knew', () => {
    const { value, migrated } = readLocalBackupSettings(OLD_ON);
    expect(migrated).toBe(true);
    expect(value.local_backups).toEqual({});
    expect(value.local_backup_legacy).toEqual({
      path: '/backups',
      retention_days: 14,
      vault_files: ['/vaults/Work.conduit', '/vaults/Lab.conduit', '/vaults/Home.conduit', '/vaults/Clinic.conduit'],
    });
  });

  it('leaves nothing to adopt when backup was off or had no folder', () => {
    expect(readLocalBackupSettings({ ...OLD_ON, local_backup_enabled: false }).value.local_backup_legacy).toBeNull();
    expect(readLocalBackupSettings({ ...OLD_ON, local_backup_path: null }).value.local_backup_legacy).toBeNull();
    expect(readLocalBackupSettings({}).value).toEqual({ local_backups: {}, local_backup_legacy: null });
  });

  it('runs once: a file that already has per-vault records is read as it is', () => {
    const raw = { ...OLD_ON, local_backups: { a: { enabled: false, path: null, retention_days: 30 } }, local_backup_legacy: null };
    const { value, migrated } = readLocalBackupSettings(raw);
    expect(migrated).toBe(false);
    expect(value.local_backups).toEqual({ a: { enabled: false, path: null, retention_days: 30 } });
    expect(value.local_backup_legacy).toBeNull();
  });

  it('is written into the settings file on the first read, and the old keys stay for older builds', () => {
    writeRaw(OLD_ON);
    settings.readSettings();
    const raw = readRaw();
    expect(raw.local_backups).toEqual({});
    expect((raw.local_backup_legacy as { path: string }).path).toBe('/backups');
    expect(raw.local_backup_enabled).toBe(true);
    expect(raw.local_backup_path).toBe('/backups');
  });

  it('drops malformed records', () => {
    const raw = { local_backups: { good: { enabled: true, path: '/b', retention_days: 7 }, bad: { enabled: 'yes' }, nofolder: { enabled: true, path: '' } } };
    expect(readLocalBackupSettings(raw).value.local_backups).toEqual({
      good: { enabled: true, path: '/b', retention_days: 7 },
      nofolder: { enabled: false, path: null, retention_days: 30 },
    });
  });
});

describe('a vault with no record of its own', () => {
  const legacy: LocalBackupSettings = readLocalBackupSettings(OLD_ON).value;

  it('adopts the old setting when its file was known', () => {
    const { backup, adopted } = vaultBackupOf(legacy, 'lin-lab', { file: '/vaults/Lab.conduit', ...noBackups });
    expect(backup).toEqual({ enabled: true, path: '/backups', retention_days: 14 });
    expect(adopted).toEqual(backup);
  });

  it('adopts it when the old folder already holds its backups (a file that moved)', () => {
    const { backup } = vaultBackupOf(legacy, 'lin-moved', { file: '/elsewhere/Moved.conduit', hasBackupsIn: (folder) => folder === '/backups' });
    expect(backup.enabled).toBe(true);
  });

  it('starts with backup off when it is new (unknown file, no backups)', () => {
    expect(vaultBackupOf(legacy, 'lin-new', { file: '/vaults/New.conduit', ...noBackups })).toEqual({ backup: LOCAL_BACKUP_OFF, adopted: null });
  });

  it('starts off when backup was off before', () => {
    const off = readLocalBackupSettings({ ...OLD_ON, local_backup_enabled: false }).value;
    expect(vaultBackupOf(off, 'lin-lab', { file: '/vaults/Lab.conduit', hasBackupsIn: () => true }).backup.enabled).toBe(false);
  });

  it('keeps its own record once it has one, even an off one', () => {
    const turnedOff = withVaultBackup(legacy, 'lin-lab', { enabled: false });
    expect(vaultBackupOf(turnedOff, 'lin-lab', { file: '/vaults/Lab.conduit', hasBackupsIn: () => true })).toEqual({
      backup: { enabled: false, path: null, retention_days: 30 },
      adopted: null,
    });
  });
});

describe('per-vault records in the settings file', () => {
  it('turning one vault off leaves another vault on', () => {
    writeRaw(OLD_ON);
    expect(store.vaultBackupSetting(target('lin-work', '/vaults/Work.conduit')).enabled).toBe(true);
    expect(store.vaultBackupSetting(target('lin-lab', '/vaults/Lab.conduit')).enabled).toBe(true);
    store.saveVaultBackup('lin-lab', { enabled: false });
    expect(store.vaultBackupSetting(target('lin-lab', '/vaults/Lab.conduit')).enabled).toBe(false);
    expect(store.vaultBackupSetting(target('lin-work', '/vaults/Work.conduit'))).toEqual({ enabled: true, path: '/backups', retention_days: 14 });
  });

  it('turning one vault on never turns on another', () => {
    writeRaw({});
    store.saveVaultBackup('lin-a', { enabled: true, path: '/a-backups' });
    expect(store.vaultBackupSetting(target('lin-a', '/vaults/A.conduit'))).toEqual({ enabled: true, path: '/a-backups', retention_days: 30 });
    expect(store.vaultBackupSetting(target('lin-b', '/vaults/B.conduit')).enabled).toBe(false);
  });

  it('keeps retention per vault', () => {
    writeRaw({});
    store.saveVaultBackup('lin-a', { enabled: true, path: '/b', retention_days: 7 });
    store.saveVaultBackup('lin-b', { enabled: true, path: '/b', retention_days: 90 });
    const saved = settings.readSettings().local_backups;
    expect(saved['lin-a'].retention_days).toBe(7);
    expect(saved['lin-b'].retention_days).toBe(90);
  });

  it('adopts by the backups already in the old folder', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-old-backups-'));
    try {
      fs.writeFileSync(path.join(folder, 'conduit-vault-vid-x-2026-01-01_10-00-00.enc'), 'x');
      writeRaw({ ...OLD_ON, local_backup_path: folder, recent_vaults: [] , last_vault_path: null, startup_vault: null });
      expect(store.vaultBackupSetting(target('lin-x', '/moved/X.conduit', 'vid-x')).path).toBe(folder);
      expect(store.vaultBackupSetting(target('lin-y', '/moved/Y.conduit', 'vid-y')).enabled).toBe(false);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('are not lost when the settings screen saves an older copy', async () => {
    writeRaw({});
    const stale = settings.readSettings();
    store.saveVaultBackup('lin-a', { enabled: true, path: '/b' });
    await handlers.get('settings_save')!({}, { settings: { ...stale, theme: 'light' } });
    expect(settings.readSettings().local_backups['lin-a']).toEqual({ enabled: true, path: '/b', retention_days: 30 });
  });
});
