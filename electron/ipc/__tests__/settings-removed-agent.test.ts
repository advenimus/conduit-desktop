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
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-removed-agent-test', relaunch: vi.fn(), quit: vi.fn() },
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
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-removed-agent-'));
  queue.denyFromOutside.mockClear();
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('a saved default agent that Conduit no longer hosts', () => {
  it('opens Claude Code instead and names the removed agent for a one-time notice', () => {
    fs.writeFileSync(file(), JSON.stringify({ default_engine: 'grok', engine_picker_completed: true }));
    const s = readSettings();
    expect(s.default_engine).toBe('claude-code');
    expect(s.removed_agent_notice).toBe('Grok Build');
  });

  it('names each removed agent the way the picker used to', () => {
    const names: Record<string, string> = {
      cursor: 'Cursor Agent',
      openclaw: 'OpenClaw',
      gemini: 'Gemini CLI',
      copilot: 'GitHub Copilot',
      opencode: 'OpenCode',
    };
    for (const [id, name] of Object.entries(names)) {
      fs.writeFileSync(file(), JSON.stringify({ default_engine: id }));
      expect(readSettings()).toMatchObject({ default_engine: 'claude-code', removed_agent_notice: name });
    }
  });

  it('keeps the notice through a save that does not clear it, like a startup cache write', () => {
    fs.writeFileSync(file(), JSON.stringify({ default_engine: 'gemini' }));
    writeSettings(readSettings());
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8')).default_engine).toBe('claude-code');
    expect(readSettings()).toMatchObject({ default_engine: 'claude-code', removed_agent_notice: 'Gemini CLI' });
  });

  it('shows the notice no more once it is cleared, across a quit and reopen', async () => {
    fs.writeFileSync(file(), JSON.stringify({ default_engine: 'gemini' }));
    await saveFromScreen({ removed_agent_notice: null });
    expect(readSettings()).toMatchObject({ default_engine: 'claude-code', removed_agent_notice: null });
  });

  it('keeps Codex and has no notice for a user who picked a hosted agent', () => {
    fs.writeFileSync(file(), JSON.stringify({ default_engine: 'codex' }));
    expect(readSettings()).toMatchObject({ default_engine: 'codex', removed_agent_notice: null });
  });

  it('falls back with no notice for a value that was never an agent', () => {
    fs.writeFileSync(file(), JSON.stringify({ default_engine: 'not-an-agent' }));
    expect(readSettings()).toMatchObject({ default_engine: 'claude-code', removed_agent_notice: null });
  });

  it('has no notice on a fresh install', () => {
    expect(readSettings()).toMatchObject({ default_engine: 'claude-code', removed_agent_notice: null });
  });
});
