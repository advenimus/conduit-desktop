// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const queue = vi.hoisted(() => ({ denyFromOutside: vi.fn() }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-external-agent-mode-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: queue, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings, registerSettingsHandlers, writeSettings } = await import('../settings.js');
registerSettingsHandlers();

const file = () => path.join(dataDir.current, 'settings.json');

function saveFromScreen(changes: Record<string, unknown>) {
  return handlers.get('settings_save')!({}, { settings: { ...readSettings(), ...changes } });
}

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-external-agent-mode-'));
  queue.denyFromOutside.mockClear();
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the external agent approval mode setting', () => {
  it('starts at Ask for changes on a fresh install', () => {
    expect(fs.existsSync(file())).toBe(false);
    expect(readSettings().external_agent_mode).toBe('ask_for_changes');
  });

  it('starts at Ask for changes for a current user after the update', () => {
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark', allow_external_agents: true }));
    expect(readSettings().external_agent_mode).toBe('ask_for_changes');
  });

  it('keeps the mode picked in Settings across a save, quit and reopen', async () => {
    await saveFromScreen({ external_agent_mode: 'full_auto' });
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).external_agent_mode).toBe('full_auto');
    expect(readSettings().external_agent_mode).toBe('full_auto');
    await saveFromScreen({ external_agent_mode: 'ask' });
    expect(readSettings().external_agent_mode).toBe('ask');
  });

  it('reads a mode this build does not know as Ask, the mode that asks most', () => {
    fs.writeFileSync(file(), JSON.stringify({ external_agent_mode: 'yolo' }));
    expect(readSettings().external_agent_mode).toBe('ask');
  });

  it('leaves waiting questions alone when the mode changes', async () => {
    await saveFromScreen({ allow_external_agents: true, external_agent_mode: 'ask' });
    await saveFromScreen({ external_agent_mode: 'full_auto' });
    expect(queue.denyFromOutside).not.toHaveBeenCalled();
  });
});

