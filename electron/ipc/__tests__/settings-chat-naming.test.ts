// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-chat-naming-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings, writeSettings } = await import('../settings.js');

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-chat-naming-'));
});
afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('"Name chats automatically" setting', () => {
  it('is on for a fresh install and for a file saved before it existed', () => {
    expect(readSettings().name_chats_automatically).toBe(true);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    expect(readSettings().name_chats_automatically).toBe(true);
  });

  it('stays off once saved off, and anything but false means on', () => {
    writeSettings({ ...readSettings(), name_chats_automatically: false });
    expect(readSettings().name_chats_automatically).toBe(false);
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ name_chats_automatically: 'no' }));
    expect(readSettings().name_chats_automatically).toBe(true);
  });
});
