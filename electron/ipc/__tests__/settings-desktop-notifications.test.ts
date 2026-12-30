// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-notifications-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings, writeSettings } = await import('../settings.js');

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-notifications-'));
});
afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('"Desktop notifications" setting', () => {
  it('is on for a fresh install and for a file saved before it existed', () => {
    expect(readSettings().desktop_notifications).toBe(true);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    expect(readSettings().desktop_notifications).toBe(true);
  });

  it('stays off once saved off, and anything but false means on', () => {
    writeSettings({ ...readSettings(), desktop_notifications: false });
    expect(readSettings().desktop_notifications).toBe(false);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ desktop_notifications: 'no' }));
    expect(readSettings().desktop_notifications).toBe(true);
  });
});

describe('"Your agent replied" and "Your agent is done" settings', () => {
  it('are off for a fresh install and for a file saved before they existed', () => {
    expect(readSettings().notify_agent_replied).toBe(false);
    expect(readSettings().notify_agent_done).toBe(false);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    expect(readSettings().notify_agent_replied).toBe(false);
    expect(readSettings().notify_agent_done).toBe(false);
  });

  it('stay on once saved on, and only true means on', () => {
    writeSettings({ ...readSettings(), notify_agent_replied: true, notify_agent_done: true });
    expect(readSettings().notify_agent_replied).toBe(true);
    expect(readSettings().notify_agent_done).toBe(true);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ notify_agent_replied: 'yes', notify_agent_done: 1 }));
    expect(readSettings().notify_agent_replied).toBe(false);
    expect(readSettings().notify_agent_done).toBe(false);
  });
});
