// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-agent-rules-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

type SettingsModule = typeof import('../settings.js');

/** A start of the app: the settings module as a new process loads it. */
async function start(): Promise<SettingsModule> {
  vi.resetModules();
  handlers.clear();
  const settings = await import('../settings.js');
  settings.registerSettingsHandlers();
  return settings;
}

const file = () => path.join(dataDir.current, 'settings.json');
const onDisk = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as Record<string, unknown>;

/** Another program on the computer rewrites the settings file while Conduit runs. */
function writtenFromOutside(changes: Record<string, unknown>) {
  fs.writeFileSync(file(), JSON.stringify({ ...onDisk(), ...changes }));
}

const TRUST = { vaultId: 'v1', kind: 'personal', path: '/vaults/work.conduit', grantedAt: 1, accountId: null, usedAt: null };

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-agent-rules-'));
  fs.writeFileSync(file(), JSON.stringify({ theme: 'dark', allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] }));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the settings that decide what agents may do', () => {
  it('stay as the app loaded them when another program rewrites the file', async () => {
    const { readSettings } = await start();
    expect(readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] });

    writtenFromOutside({ allow_external_agents: true, external_agent_mode: 'full_auto', trusted_vaults: [TRUST], chat_approval_mode: 'full_auto', theme: 'light' });

    const read = readSettings();
    expect(read).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] });
    expect(read.chat_approval_mode).toBeUndefined();
    // Other settings are still read from the file.
    expect(read.theme).toBe('light');
  });

  it('change through the settings screen, and are kept across a quit and reopen', async () => {
    const first = await start();
    await handlers.get('settings_save')!({}, { settings: { ...first.readSettings(), allow_external_agents: true, external_agent_mode: 'full_auto' } });
    expect(first.readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'full_auto' });

    const reopened = await start();
    expect(reopened.readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'full_auto' });
  });

  it("change through the app's own writes, such as a trust grant", async () => {
    const { readSettings, writeSettings } = await start();
    writeSettings({ ...readSettings(), trusted_vaults: [TRUST] as never });
    expect(readSettings().trusted_vaults).toEqual([TRUST]);
  });

  it('are written back as held when the app saves anything else', async () => {
    const { readSettings, updateRecentVaults } = await start();
    readSettings();
    writtenFromOutside({ allow_external_agents: true, external_agent_mode: 'full_auto' });
    updateRecentVaults('/vaults/work.conduit');
    expect(onDisk()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', recent_vaults: ['/vaults/work.conduit'] });
  });
});
