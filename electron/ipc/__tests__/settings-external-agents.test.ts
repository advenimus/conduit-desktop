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
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-external-agents-test', relaunch: vi.fn(), quit: vi.fn() },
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
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-external-agents-'));
  queue.denyFromOutside.mockClear();
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('"Allow external agents" setting', () => {
  it('starts off on a fresh install, with no update notice to show', () => {
    expect(fs.existsSync(file())).toBe(false);
    const s = readSettings();
    expect(s.allow_external_agents).toBe(false);
    expect(s.external_agents_notice_seen).toBe(true);
  });

  it('starts off after the update for a current user, who has the notice to see once', () => {
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark', onboarding_completed: true }));
    const s = readSettings();
    expect(s.allow_external_agents).toBe(false);
    expect(s.external_agents_notice_seen).toBe(false);
  });

  it('keeps the notice seen and the switch on across a save, quit and reopen', () => {
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark' }));
    writeSettings({ ...readSettings(), allow_external_agents: true, external_agents_notice_seen: true });
    const reopened = readSettings();
    expect(reopened.allow_external_agents).toBe(true);
    expect(reopened.external_agents_notice_seen).toBe(true);
  });

  it('denies what external agents are waiting on when Settings turns it off, and not otherwise', async () => {
    await saveFromScreen({ allow_external_agents: true });
    expect(queue.denyFromOutside).not.toHaveBeenCalled();
    await saveFromScreen({ theme: 'light' });
    expect(queue.denyFromOutside).not.toHaveBeenCalled();
    await saveFromScreen({ allow_external_agents: false });
    expect(queue.denyFromOutside).toHaveBeenCalledTimes(1);
    expect(readSettings().allow_external_agents).toBe(false);
  });
});
