// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));
vi.mock('../settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => '/tmp', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/x.sock' }));
vi.mock('../../services/agent-instructions.js', () => ({ getMcpServerPath: () => '/tmp/mcp.js' }));
vi.mock('../../services/ai/cli-harnesses.js', () => ({}));
vi.mock('../../services/ai/agent-working-dir.js', () => ({}));
vi.mock('../../services/ssh/resolve-auth.js', () => ({ resolveSshAuth: () => ({}), resolveSshAuthSystem: () => ({}) }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ isFreeRdpAvailable: () => true, ensureFreeRdpReady: async () => undefined }));
vi.mock('../../services/rdp/rdp-log.js', () => ({ rdpLog: () => undefined }));
vi.mock('../web-autofill.js', () => ({ saveAutofillSelectors: () => undefined }));

const { SessionRegistry } = await import('../../services/session-record.js');
const { registerTerminalHandlers } = await import('../terminal.js');
const { registerRdpHandlers } = await import('../rdp.js');
const { registerVncHandlers } = await import('../vnc.js');
const { registerWebHandlers } = await import('../web.js');
const { registerCommandHandlers } = await import('../command.js');

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22 },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'shared-host', port: 1 },
  { id: 'e-vnc', name: 'Mac mini', entry_type: 'vnc', host: 'shared-host', port: 1 },
  { id: 'e-site', name: 'Router admin', entry_type: 'web', host: 'https://router.lan', port: null },
  { id: 'e-cmd', name: 'Restart service', entry_type: 'command', host: null, port: null, config: { command: 'true', runAsMode: 'current' } },
];

function fakeState() {
  return {
    mcpConnections: new SessionRegistry(),
    currentVaultPath: '/vaults/mine.conduit',
    vault: { isUnlocked: () => true },
    teamVaultManager: { getActiveVaultId: () => null as string | null },
    getMainWindow: () => null,
    getActiveVault: () => ({
      isUnlocked: () => true,
      listEntries: () => ENTRIES,
      getCredential: () => ({ username: 'root', password: 'pw' }),
      getEntry: (id: string) => ENTRIES.find((e) => e.id === id),
    }),
    terminalManager: {
      createLocalShell: () => 'shell-1',
      createSshSession: async () => 'ssh-1',
    },
    rdpManager: {
      create: () => ({ setWindow: () => undefined, connect: async () => undefined, getDimensions: () => ({ width: 1, height: 1 }) }),
    },
    vncManager: {
      create: async () => undefined,
      connect: async () => ({ wsUrl: 'ws://x' }),
      getOrThrow: () => ({ getInfo: () => ({}) }),
    },
    webManager: {
      onPageLoaded: null as unknown,
      createSession: () => 'web-1',
      closeSession: () => undefined,
    },
    commandExecutor: {
      run: new EventEmitter(),
      execute(): unknown {
        this.run = new EventEmitter();
        return this.run;
      },
    },
  };
}

const PERSONAL = { kind: 'personal', path: '/vaults/mine.conduit' };
const MANUAL = { kind: 'manual' };

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const origins = () => [...state.mcpConnections.values()].map((r) => [r.session_id, r.origin]);

beforeEach(() => {
  handlers.clear();
  state = fakeState();
  registerTerminalHandlers();
  registerRdpHandlers();
  registerVncHandlers();
  registerWebHandlers();
  registerCommandHandlers();
});

describe('sessions the user opens record where they came from', () => {
  it('a local shell records the open vault, no entry, and Manual', async () => {
    await invoke('local_shell_create', {});

    expect(origins()).toEqual([['shell-1', { vault: PERSONAL, entryId: null, openedBy: MANUAL }]]);
  });

  it('an SSH session opened from an entry records that entry and its name', async () => {
    await invoke('ssh_session_create', { host: '10.0.0.5', port: 22, entryId: 'e-ssh', username: 'root', password: 'pw' });

    expect(origins()).toEqual([['ssh-1', { vault: PERSONAL, entryId: 'e-ssh', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('Web server');
  });

  it('a quick-connect SSH session records no entry, even when an entry has the same host and port', async () => {
    await invoke('ssh_session_create', { host: '10.0.0.5', port: 22, username: 'root', password: 'pw' });

    expect(origins()).toEqual([['ssh-1', { vault: PERSONAL, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('SSH 10.0.0.5');
  });

  it.each([
    ['rdp_connect', 'e-rdp', 'Windows box'],
    ['vnc_connect', 'e-vnc', 'Mac mini'],
  ])('%s from an entry records that entry and its name', async (channel, entryId, name) => {
    await invoke(channel, { sessionId: entryId, host: 'shared-host', port: 1, username: 'u', password: 'p', entryId });

    expect(origins()).toEqual([[entryId, { vault: PERSONAL, entryId, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get(entryId)?.name).toBe(name);
  });

  it.each([
    ['rdp_connect', 'RDP shared-host'],
    ['vnc_connect', 'VNC shared-host'],
  ])('%s from quick connect records no entry', async (channel, name) => {
    await invoke(channel, { sessionId: 'quick-1', host: 'shared-host', port: 1, username: 'u', password: 'p' });

    expect(origins()).toEqual([['quick-1', { vault: PERSONAL, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('quick-1')?.name).toBe(name);
  });

  it('a web session opened from an entry records that entry', async () => {
    await invoke('web_session_create', { url: 'https://router.lan/login', entryId: 'e-site' });

    expect(origins()).toEqual([['web-1', { vault: PERSONAL, entryId: 'e-site', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('web-1')?.name).toBe('Web router.lan');
  });

  it('a quick-connect web session records no entry', async () => {
    await invoke('web_session_create', { url: 'https://router.lan/login' });

    expect(origins()).toEqual([['web-1', { vault: PERSONAL, entryId: null, openedBy: MANUAL }]]);
  });

  it('a command entry the user runs is recorded until it exits', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', entryId: 'e-cmd' });

    expect(origins()).toEqual([['cmd-tab', { vault: PERSONAL, entryId: 'e-cmd', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('cmd-tab')?.name).toBe('Restart service');

    state.commandExecutor.run.emit('exit', 0);
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a command that fails to run drops its record', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', entryId: 'e-cmd' });

    state.commandExecutor.run.emit('error', 'spawn failed');
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a rerun in the same tab keeps its record when the earlier run exits late', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', entryId: 'e-cmd' });
    const firstRun = state.commandExecutor.run;
    await invoke('command_execute', { sessionId: 'cmd-tab', entryId: 'e-cmd' });

    firstRun.emit('exit', 0);
    expect(origins()).toEqual([['cmd-tab', { vault: PERSONAL, entryId: 'e-cmd', openedBy: MANUAL }]]);
  });
});
