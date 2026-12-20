// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-chat-defaults-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings, registerSettingsHandlers } = await import('../settings.js');
registerSettingsHandlers();

const file = () => path.join(dataDir.current, 'settings.json');

function saveFromScreen(changes: Record<string, unknown>) {
  return handlers.get('settings_save')!({}, { settings: { ...readSettings(), ...changes } });
}

const PICKED = {
  provider: 'codex',
  models: { claude: 'sonnet', codex: 'gpt-6.1-sol' },
  efforts: { claude: { sonnet: 'high', default: 'low' }, codex: { 'gpt-6.1-sol': 'max' } },
};

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-chat-defaults-'));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the New chats settings', () => {
  it('start unset on a fresh install and for a file from before them', () => {
    expect(readSettings().chat_defaults).toEqual({ provider: null, models: { claude: null, codex: null }, efforts: { claude: {}, codex: {} } });
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark' }));
    expect(readSettings().chat_defaults.provider).toBeNull();
  });

  it('keep what was picked across a save, quit and reopen', async () => {
    await saveFromScreen({ chat_defaults: PICKED });
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).chat_defaults).toEqual(PICKED);
    expect(readSettings().chat_defaults).toEqual(PICKED);
  });

  it('save only what a new chat can start on', async () => {
    await saveFromScreen({ chat_defaults: { provider: 'gemini', models: { claude: 'claude-9' }, efforts: { claude: { sonnet: 'turbo' } } } });
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).chat_defaults).toEqual({ provider: null, models: { claude: null, codex: null }, efforts: { claude: {}, codex: {} } });
  });
});
