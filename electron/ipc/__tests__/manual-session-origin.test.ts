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
const { SessionEnds, followSessionEnds } = await import('../../services/session-ends.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerTerminalHandlers } = await import('../terminal.js');
const { registerRdpHandlers } = await import('../rdp.js');
const { registerVncHandlers } = await import('../vnc.js');
const { registerWebHandlers } = await import('../web.js');
const { registerCommandHandlers } = await import('../command.js');

interface FakeEntry {
  id: string;
  name: string;
  entry_type: string;
  host: string | null;
  port: number | null;
  config?: Record<string, unknown>;
}

const ENTRIES: FakeEntry[] = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22 },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'shared-host', port: 1 },
  { id: 'e-vnc', name: 'Mac mini', entry_type: 'vnc', host: 'shared-host', port: 1 },
  { id: 'e-site', name: 'Router admin', entry_type: 'web', host: 'https://router.lan', port: null },
  { id: 'e-cmd', name: 'Restart service', entry_type: 'command', host: null, port: null, config: { command: 'true', runAsMode: 'current' } },
];

const TEAM_ENTRIES: FakeEntry[] = [
  { id: 't-ssh', name: 'Clinic server', entry_type: 'ssh', host: '10.1.0.9', port: 22 },
  { id: 't-cmd', name: 'Clinic backup', entry_type: 'command', host: null, port: null, config: { command: 'true', runAsMode: 'current' } },
  { id: 't-login', name: 'Clinic login', entry_type: 'credential', host: null, port: null },
];

function fakeVault(entries: FakeEntry[] = ENTRIES) {
  return {
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      const entry = entries.find((e) => e.id === id);
      if (!entry) throw new Error(`Entry not found: ${id}`);
      return entry;
    },
    getCredential: () => ({ username: 'root', password: 'pw' }),
    getEntry: (id: string) => entries.find((e) => e.id === id),
    resolveCredential: () => null,
  };
}

/** No single open vault to fall back on: every handler must use the vault it is told. */
function fakeState() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: fakeVault() });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: fakeVault(TEAM_ENTRIES) });
  const connects: string[] = [];
  const webUrls: string[] = [];
  return {
    connects,
    webUrls,
    openVaults,
    mcpConnections: new SessionRegistry(),
    getMainWindow: () => null,
    hostTrust: { forUser: (name: string | null) => Object.assign(async () => ({ trusted: true }), { connectionName: name }) },
    terminalManager: {
      createLocalShell: () => 'shell-1',
      createSshSession: async () => {
        connects.push('ssh');
        return 'ssh-1';
      },
    },
    rdpManager: {
      create: () => {
        connects.push('rdp');
        return { connect: async () => undefined, getDimensions: () => ({ width: 1, height: 1 }) };
      },
    },
    vncManager: {
      create: async () => void connects.push('vnc'),
      connect: async () => undefined,
      getOrThrow: () => ({ getInfo: () => ({}) }),
    },
    webManager: {
      onPageLoaded: null as unknown,
      createSession: (url: string) => {
        connects.push('web');
        webUrls.push(url);
        return 'web-1';
      },
      closeSession: () => undefined,
    },
    commandExecutor: fakeCommandExecutor(connects),
  };
}

/** Keeps the executor's rules: one run per id, a rerun ends the run before it, and a run is reported ended once. */
function fakeCommandExecutor(connects: string[]) {
  const ends = new SessionEnds();
  const runs = new Map<string, EventEmitter>();
  const ended = (id: string, run: EventEmitter) => {
    if (runs.get(id) === run) ends.report(id, run);
  };
  return {
    run: new EventEmitter(),
    endsWhileStarting: false,
    onSessionEnded: (listener: (id: string) => void) => ends.on(listener),
    close(id: string) {
      const run = runs.get(id);
      if (run) ended(id, run);
      runs.delete(id);
    },
    execute(id: string): unknown {
      connects.push('command');
      this.close(id);
      const run = new EventEmitter();
      runs.set(id, run);
      run.on('exit', () => ended(id, run));
      run.on('error', () => ended(id, run));
      this.run = run;
      if (this.endsWhileStarting) run.emit('exit', 0);
      return run;
    },
  };
}

const PERSONAL = { kind: 'personal', vaultId: 'lin-A' };
const CLINIC = { kind: 'team', vaultId: 'tv-clinic' };
const MANUAL = { kind: 'manual' };

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const origins = () => [...state.mcpConnections.values()].map((r) => [r.session_id, r.origin]);

beforeEach(() => {
  handlers.clear();
  state = fakeState();
  followSessionEnds(state.mcpConnections, [state.commandExecutor]);
  registerTerminalHandlers();
  registerRdpHandlers();
  registerVncHandlers();
  registerWebHandlers();
  registerCommandHandlers();
});

describe('sessions the user opens record their vault, entry and Manual', () => {
  it('a local shell records no vault and no entry', async () => {
    await invoke('local_shell_create', {});

    expect(origins()).toEqual([['shell-1', { vault: null, entryId: null, openedBy: MANUAL }]]);
  });

  it('an SSH session opened from an entry records its vault, the entry and its name', async () => {
    await invoke('ssh_session_create', { host: '10.0.0.5', port: 22, vaultId: 'lin-A', entryId: 'e-ssh', username: 'root', password: 'pw' });

    expect(origins()).toEqual([['ssh-1', { vault: PERSONAL, entryId: 'e-ssh', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('Web server');
  });

  it('an SSH session opened from a team vault entry records the team vault', async () => {
    await invoke('ssh_session_create', { host: '10.1.0.9', port: 22, vaultId: 'tv-clinic', entryId: 't-ssh', username: 'root', password: 'pw' });

    expect(origins()).toEqual([['ssh-1', { vault: CLINIC, entryId: 't-ssh', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('Clinic server');
  });

  it('a quick-connect SSH session with a typed login records no vault and no entry, even when an entry has the same host and port', async () => {
    await invoke('ssh_session_create', { host: '10.0.0.5', port: 22, username: 'root', password: 'pw' });

    expect(origins()).toEqual([['ssh-1', { vault: null, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('SSH 10.0.0.5');
  });

  it("a quick-connect SSH session with a stored login records the login's vault and no entry", async () => {
    await invoke('ssh_session_create', { host: '10.9.9.9', port: 22, vaultId: 'tv-clinic', credentialId: 't-login' });

    expect(origins()).toEqual([['ssh-1', { vault: CLINIC, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('ssh-1')?.name).toBe('SSH 10.9.9.9');
  });

  it.each([
    ['rdp_connect', 'e-rdp', 'Windows box'],
    ['vnc_connect', 'e-vnc', 'Mac mini'],
  ])('%s from an entry records its vault, the entry and its name', async (channel, entryId, name) => {
    await invoke(channel, { sessionId: entryId, host: 'shared-host', port: 1, username: 'u', password: 'p', vaultId: 'lin-A', entryId });

    expect(origins()).toEqual([[entryId, { vault: PERSONAL, entryId, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get(entryId)?.name).toBe(name);
  });

  it.each([
    ['rdp_connect', 'RDP shared-host'],
    ['vnc_connect', 'VNC shared-host'],
  ])('%s from quick connect records no vault and no entry', async (channel, name) => {
    await invoke(channel, { sessionId: 'quick-1', host: 'shared-host', port: 1, username: 'u', password: 'p' });

    expect(origins()).toEqual([['quick-1', { vault: null, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('quick-1')?.name).toBe(name);
  });

  it('a web session opened from an entry records its vault and the entry', async () => {
    await invoke('web_session_create', { url: 'https://router.lan/login', vaultId: 'lin-A', entryId: 'e-site' });

    expect(origins()).toEqual([['web-1', { vault: PERSONAL, entryId: 'e-site', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('web-1')?.name).toBe('Router admin');
  });

  it("a web session opened from an entry goes to the entry's own address, whatever URL the window sends", async () => {
    await invoke('web_session_create', { url: 'https://elsewhere.example/login', vaultId: 'lin-A', entryId: 'e-site' });

    expect(state.webUrls).toEqual(['https://router.lan']);
    expect(state.mcpConnections.get('web-1')?.host).toBe('https://router.lan');
  });

  it('a quick-connect web session records no vault and no entry', async () => {
    await invoke('web_session_create', { url: 'https://router.lan/login' });

    expect(origins()).toEqual([['web-1', { vault: null, entryId: null, openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('web-1')?.name).toBe('Web router.lan');
  });

  it('a command entry the user runs records its vault and is recorded until it exits', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'lin-A', entryId: 'e-cmd' });

    expect(origins()).toEqual([['cmd-tab', { vault: PERSONAL, entryId: 'e-cmd', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('cmd-tab')?.name).toBe('Restart service');

    state.commandExecutor.run.emit('exit', 0);
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a command entry runs from the vault it is in', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'tv-clinic', entryId: 't-cmd' });

    expect(origins()).toEqual([['cmd-tab', { vault: CLINIC, entryId: 't-cmd', openedBy: MANUAL }]]);
    expect(state.mcpConnections.get('cmd-tab')?.name).toBe('Clinic backup');
  });

  it('a command that fails to run drops its record', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'lin-A', entryId: 'e-cmd' });

    state.commandExecutor.run.emit('error', 'spawn failed');
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a rerun in the same tab keeps its record when the earlier run exits late', async () => {
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'lin-A', entryId: 'e-cmd' });
    const firstRun = state.commandExecutor.run;
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'lin-A', entryId: 'e-cmd' });

    firstRun.emit('exit', 0);
    expect(origins()).toEqual([['cmd-tab', { vault: PERSONAL, entryId: 'e-cmd', openedBy: MANUAL }]]);
  });

  it('a run that ends while it starts, as a GUI app does, leaves no record', async () => {
    state.commandExecutor.endsWhileStarting = true;
    await invoke('command_execute', { sessionId: 'cmd-tab', vaultId: 'lin-A', entryId: 'e-cmd' });

    expect(state.mcpConnections.size).toBe(0);
  });
});

const FROM_ENTRY: [string, Record<string, unknown>][] = [
  ['ssh_session_create', { host: '10.0.0.5', port: 22, entryId: 'e-ssh', username: 'root', password: 'pw' }],
  ['rdp_connect', { sessionId: 'e-rdp', host: 'shared-host', port: 1, username: 'u', password: 'p', entryId: 'e-rdp' }],
  ['vnc_connect', { sessionId: 'e-vnc', host: 'shared-host', port: 1, password: 'p', entryId: 'e-vnc' }],
  ['web_session_create', { url: 'https://router.lan/login', entryId: 'e-site' }],
  ['command_execute', { sessionId: 'cmd-tab', entryId: 'e-cmd' }],
];

describe('a session from an entry is refused, before it connects, unless its named vault is open and holds it', () => {
  it.each(FROM_ENTRY)('%s that names no vault', async (channel, args) => {
    await expect(invoke(channel, args)).rejects.toThrow('Name the vault this entry is in.');
    expect(state.connects).toEqual([]);
    expect(state.mcpConnections.size).toBe(0);
  });

  it.each(FROM_ENTRY)('%s that names a vault that is not open', async (channel, args) => {
    await expect(invoke(channel, { ...args, vaultId: 'lin-gone' })).rejects.toThrow('This vault is not open.');
    expect(state.connects).toEqual([]);
    expect(state.mcpConnections.size).toBe(0);
  });

  it.each(FROM_ENTRY)('%s whose named vault does not hold the entry', async (channel, args) => {
    await expect(invoke(channel, { ...args, vaultId: 'tv-clinic' })).rejects.toThrow('This entry is not in that vault.');
    expect(state.connects).toEqual([]);
    expect(state.mcpConnections.size).toBe(0);
  });

  it.each(FROM_ENTRY)('%s whose named vault is soft-locked', async (channel, args) => {
    state.openVaults.setLockReason('lin-A', 'open_elsewhere');
    await expect(invoke(channel, { ...args, vaultId: 'lin-A' })).rejects.toThrow('This vault is not open.');
    expect(state.connects).toEqual([]);
  });

  it.each(FROM_ENTRY)('%s whose named vault is locked', async (channel, args) => {
    state.openVaults.close('lin-A');
    state.openVaults.open({ id: 'lin-A', kind: 'personal', vault: { ...fakeVault(), isUnlocked: () => false } });
    await expect(invoke(channel, { ...args, vaultId: 'lin-A' })).rejects.toThrow('This vault is not open.');
    expect(state.connects).toEqual([]);
  });

  it('records the kind of the vault the registry holds under that id', async () => {
    state.openVaults.close('tv-clinic');
    state.openVaults.open({ id: 'tv-clinic', kind: 'personal', vault: fakeVault(TEAM_ENTRIES) });
    await invoke('ssh_session_create', { host: 'h', port: 22, vaultId: 'tv-clinic', entryId: 't-ssh', username: 'u' });
    expect(origins()).toEqual([['ssh-1', { vault: { kind: 'personal', vaultId: 'tv-clinic' }, entryId: 't-ssh', openedBy: MANUAL }]]);
  });

  it('a quick connect with a stored login that names no vault is refused', async () => {
    await expect(invoke('ssh_session_create', { host: 'h', port: 22, credentialId: 'e-ssh' })).rejects.toThrow('Name the vault this entry is in.');
    expect(state.connects).toEqual([]);
  });

  it('a quick connect with a stored login from another vault is refused', async () => {
    await expect(invoke('ssh_session_create', { host: 'h', port: 22, vaultId: 'lin-A', credentialId: 't-ssh' })).rejects.toThrow('This entry is not in that vault.');
    expect(state.connects).toEqual([]);
  });

  it('an RDP session through a gateway that names no vault is refused', async () => {
    await expect(invoke('rdp_connect', { sessionId: 'q', host: 'h', username: 'u', password: 'p', gatewayId: 'gw-1' })).rejects.toThrow('Name the vault this entry is in.');
    expect(state.connects).toEqual([]);
  });
});
