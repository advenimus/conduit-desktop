// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-agent-panel-keys-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { readSettings } = await import('../settings.js');

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-agent-panel-keys-'));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('settings saved while the agent panel existed', () => {
  it('load without the panel keys and keep every other saved value', () => {
    fs.writeFileSync(
      path.join(dataDir.current, 'settings.json'),
      JSON.stringify({
        theme: 'dark',
        cli_font_size: 16,
        default_working_directory: '/work',
        default_engine: 'codex',
        engine_picker_completed: true,
        removed_agent_notice: 'Gemini CLI',
        cached_engine_models: { codex: { models: [], updatedAt: '2026-01-01T00:00:00Z' } },
      }),
    );
    const settings = readSettings() as unknown as Record<string, unknown>;
    expect(settings).toMatchObject({ theme: 'dark', cli_font_size: 16, default_working_directory: '/work' });
    for (const key of ['default_engine', 'engine_picker_completed', 'removed_agent_notice', 'cached_engine_models']) {
      expect(settings).not.toHaveProperty(key);
    }
  });

  it('a fresh install has none of the panel keys either', () => {
    const settings = readSettings() as unknown as Record<string, unknown>;
    expect(settings).not.toHaveProperty('default_engine');
    expect(settings).not.toHaveProperty('engine_picker_completed');
  });
});
