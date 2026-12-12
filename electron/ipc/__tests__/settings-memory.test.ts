// @vitest-environment node
// "Use memory" and the memory home are kept per computer in the settings file; they change only
// through their own channels, never from a saved settings screen holding older values.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-memory-settings-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings, writeSettings, registerSettingsHandlers } = await import('../settings.js');
registerSettingsHandlers();

const file = () => path.join(dataDir.current, 'settings.json');
const saveFromScreen = (changes: Record<string, unknown>) => handlers.get('settings_save')!({}, { settings: { ...readSettings(), ...changes } });

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-memory-settings-'));
});
afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('"Use memory"', () => {
  it('is on for a fresh install and for a file from before it existed, and anything but false means on', () => {
    expect(readSettings().use_memory).toBe(true);
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark' }));
    expect(readSettings().use_memory).toBe(true);
    fs.writeFileSync(file(), JSON.stringify({ use_memory: 'no' }));
    expect(readSettings().use_memory).toBe(true);
  });

  it('stays off after a restart: it is read back from the file', () => {
    writeSettings({ ...readSettings(), use_memory: false });
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).use_memory).toBe(false);
    expect(readSettings().use_memory).toBe(false);
  });

  it('is not changed by a settings screen saved with an older value', () => {
    writeSettings({ ...readSettings(), use_memory: false });
    return saveFromScreen({ use_memory: true, theme: 'light' }).then(() => {
      expect(readSettings()).toMatchObject({ use_memory: false, theme: 'light' });
    });
  });
});

describe('the memory home setting', () => {
  it('is none until the user picks one, and is read back as a file and a lineage', () => {
    expect(readSettings().memory_home).toBeNull();
    writeSettings({ ...readSettings(), memory_home: { path: '/vaults/B.conduit', lineageId: 'lin-b' } });
    expect(readSettings().memory_home).toEqual({ path: '/vaults/B.conduit', lineageId: 'lin-b' });
    fs.writeFileSync(file(), JSON.stringify({ memory_home: 'B' }));
    expect(readSettings().memory_home).toBeNull();
  });

  it('is not changed by a settings screen saved with an older value', async () => {
    writeSettings({ ...readSettings(), memory_home: { path: '/vaults/B.conduit', lineageId: 'lin-b' } });
    await saveFromScreen({ memory_home: null });
    expect(readSettings().memory_home).toEqual({ path: '/vaults/B.conduit', lineageId: 'lin-b' });
  });
});
