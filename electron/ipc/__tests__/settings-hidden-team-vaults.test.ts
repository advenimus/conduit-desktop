// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-hidden-team-test', relaunch: vi.fn(), quit: vi.fn() },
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
settings.registerSettingsHandlers();

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-hidden-team-'));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('team vaults removed from the Vaults panel', () => {
  it('stay hidden on this computer until the vault is opened', () => {
    expect(settings.hideTeamVault('tv-1')).toEqual(['tv-1']);
    expect(settings.hideTeamVault('tv-2')).toEqual(['tv-1', 'tv-2']);
    expect(settings.hideTeamVault('tv-1')).toEqual(['tv-1', 'tv-2']);
    settings.showTeamVault('tv-1');
    expect(settings.readSettings().hidden_team_vaults).toEqual(['tv-2']);
  });

  it('are not lost when the settings screen saves an older copy', async () => {
    const stale = settings.readSettings();
    settings.hideTeamVault('tv-1');
    await handlers.get('settings_save')!({}, { settings: { ...stale, theme: 'light' } });
    expect(settings.readSettings().hidden_team_vaults).toEqual(['tv-1']);
    expect(settings.readSettings().theme).toBe('light');
  });

  it('end the last-team-vault-used rule for that vault only', () => {
    settings.updateLastVaultContext('team', 'tv-1');
    settings.forgetLastTeamVault('tv-2');
    expect(settings.readSettings()).toMatchObject({ last_vault_type: 'team', last_team_vault_id: 'tv-1' });
    settings.forgetLastTeamVault('tv-1');
    expect(settings.readSettings()).toMatchObject({ last_vault_type: null, last_team_vault_id: null });
  });
});
