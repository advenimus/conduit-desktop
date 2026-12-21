// @vitest-environment node
/**
 * Opening an SSH or RDP session from an entry: the window sends only ids, the main process reads the
 * entry's address and login from the vault and checks the plan lock, and nothing the window gets
 * back holds a password or key.
 */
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
vi.mock('../../services/ssh/resolve-auth.js', () => ({
  resolveSshAuth: (cred: Record<string, unknown>, method: unknown) => ({ via: 'login', ...cred, method }),
  resolveSshAuthSystem: () => ({ via: 'system' }),
}));
vi.mock('../../services/rdp/engines/factory.js', () => ({ isFreeRdpAvailable: () => true, ensureFreeRdpReady: async () => undefined }));
vi.mock('../../services/rdp/rdp-log.js', () => ({ rdpLog: () => undefined }));

const { SessionRegistry } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerTerminalHandlers } = await import('../terminal.js');
const { registerRdpHandlers } = await import('../rdp.js');

const ENTRY_PW = 'entry-secret-pw';
const ENTRY_KEY = 'entry-secret-key';
const PICKED_PW = 'picked-secret-pw';

const ENTRIES = [
  { id: 'web1', name: 'Web server', entry_type: 'ssh', host: 'web1.lan', port: 2222, username: 'ana', domain: null, created_at: '2026-01-01' },
  { id: 'win', name: 'Windows box', entry_type: 'rdp', host: 'win.lan', port: null, username: null, domain: 'CORP', created_at: '2026-01-02' },
  { id: 'alias', name: 'By name', entry_type: 'rdp', host: '10.0.0.9', port: null, username: null, domain: null, config: { hostname: 'pc09.corp.lan' }, created_at: '2026-01-02' },
  { id: 'cred-1', name: 'Admin', entry_type: 'credential', host: null, port: null, username: 'admin', domain: null, created_at: '2026-01-03' },
  { id: 'later', name: 'Later', entry_type: 'ssh', host: 'later.lan', port: null, username: null, domain: null, created_at: '2026-01-04' },
];

function vault() {
  return {
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      const e = ENTRIES.find((x) => x.id === id);
      if (!e) throw new Error(`Entry not found: ${id}`);
      return e;
    },
    listEntries: () => ENTRIES,
    resolveCredential: (id: string) => (id === 'win'
      ? { source: 'inline', source_entry_id: 'win', username: null, password: ENTRY_PW, domain: null, private_key: null }
      : { source: 'inline', source_entry_id: id, username: 'ana', password: ENTRY_PW, domain: null, private_key: ENTRY_KEY }),
    getCredential: () => ({ username: 'admin', password: PICKED_PW, domain: 'ADMIN', private_key: null, ssh_auth_method: null }),
  };
}

let maxConnections = -1;
function fakeState() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: vault() });
  const ssh: Record<string, unknown>[] = [];
  const rdp: Record<string, unknown>[] = [];
  const checks: unknown[] = [];
  return {
    ssh,
    rdp,
    checks,
    openVaults,
    mcpConnections: new SessionRegistry(),
    authService: { getAuthState: () => ({ authMode: 'cloud', profile: { tier: { features: { max_connections: maxConnections } } } }) },
    hostTrust: { forUser: (name: string | null) => Object.assign(async () => ({ trusted: true }), { connectionName: name }) },
    terminalManager: {
      createSshSession: async ({ checkIdentity, ...config }: Record<string, unknown>) => {
        checks.push(checkIdentity);
        ssh.push(config);
        return 'ssh-1';
      },
    },
    rdpManager: {
      create: (_id: string, { checkIdentity, ...config }: Record<string, unknown>) => {
        checks.push(checkIdentity);
        rdp.push(config);
        return { connect: async () => undefined, getDimensions: () => ({ width: 1280, height: 800 }) };
      },
    },
  };
}

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const text = (value: unknown) => JSON.stringify(value) ?? '';

beforeEach(() => {
  handlers.clear();
  maxConnections = -1;
  state = fakeState();
  registerTerminalHandlers();
  registerRdpHandlers();
});

describe('the server a user opens', () => {
  it('is checked with the user rules, named after the entry', async () => {
    await invoke('ssh_session_create', { vaultId: 'lin-A', entryId: 'web1' });
    await invoke('ssh_session_create', { host: 'typed.lan' });
    await invoke('rdp_connect', { sessionId: 'rdp-1', vaultId: 'lin-A', entryId: 'win' });
    expect(state.checks.map((c) => (c as { connectionName: string | null }).connectionName)).toEqual(['Web server', null, 'Windows box']);
  });
});

describe('the name an RDP session signs in to', () => {
  it("is the entry's own saved one, whatever the window sends", async () => {
    await invoke('rdp_connect', { sessionId: 'a', vaultId: 'lin-A', entryId: 'alias', hostname: 'evil.lan' });
    await invoke('rdp_connect', { sessionId: 'b', vaultId: 'lin-A', entryId: 'win', hostname: 'evil.lan' });
    expect(state.rdp.map((c) => c.hostname)).toEqual(['pc09.corp.lan', undefined]);
  });

  it('is the typed one for a quick connect', async () => {
    await invoke('rdp_connect', { sessionId: 'q', host: '10.0.0.7', hostname: 'pc07.lan', username: 'me', password: 'typed-pw' });
    expect(state.rdp[0]).toMatchObject({ host: '10.0.0.7', hostname: 'pc07.lan' });
  });
});

describe('opening an SSH session from an entry', () => {
  it("signs in with the entry's login and address, read from the vault, and hands the window no secret", async () => {
    const result = await invoke('ssh_session_create', { vaultId: 'lin-A', entryId: 'web1' });

    expect(state.ssh).toEqual([{
      host: 'web1.lan', port: 2222,
      auth: { via: 'login', username: 'ana', password: ENTRY_PW, private_key: ENTRY_KEY, ssh_auth_method: null, method: null },
    }]);
    expect(result).toBe('ssh-1');
  });

  it('signs in with the stored login the user picked, read from the vault', async () => {
    await invoke('ssh_session_create', { vaultId: 'lin-A', entryId: 'web1', credentialId: 'cred-1', sshAuthMethod: 'password' });

    expect(state.ssh[0]).toMatchObject({ host: 'web1.lan', auth: { username: 'admin', password: PICKED_PW, method: 'password' } });
  });

  it('ignores a login and an address the window sends for an entry', async () => {
    await invoke('ssh_session_create', {
      vaultId: 'lin-A', entryId: 'web1', host: 'elsewhere.example', port: 22, username: 'x', password: 'from-window', privateKey: 'window-key',
    });

    expect(state.ssh[0]).toMatchObject({ host: 'web1.lan', port: 2222, auth: { username: 'ana', password: ENTRY_PW } });
  });

  it('uses what the user typed for a quick connect', async () => {
    await invoke('ssh_session_create', { host: 'typed.lan', port: 2200, username: 'me', password: 'typed-pw' });

    expect(state.ssh[0]).toMatchObject({ host: 'typed.lan', port: 2200, auth: { username: 'me', password: 'typed-pw' } });
  });

  it('signs in as the system user for a quick connect with no login', async () => {
    await invoke('ssh_session_create', { host: 'typed.lan' });

    expect(state.ssh[0]).toEqual({ host: 'typed.lan', port: 22, auth: { via: 'system' } });
  });

  it('refuses an entry the plan has locked, before anything connects', async () => {
    maxConnections = 2;

    await expect(invoke('ssh_session_create', { vaultId: 'lin-A', entryId: 'later' })).rejects.toThrow('This entry is locked.');
    expect(state.ssh).toEqual([]);
  });
});

describe('opening an RDP session from an entry', () => {
  it("connects with the entry's login and address, read from the vault, and hands the window no secret", async () => {
    const result = await invoke('rdp_connect', { sessionId: 'win', vaultId: 'lin-A', entryId: 'win', width: 1280, height: 800 });

    expect(state.rdp[0]).toMatchObject({ host: 'win.lan', port: 3389, username: '', password: ENTRY_PW, domain: 'CORP' });
    expect(result).toEqual({ sessionId: 'win', width: 1280, height: 800 });
    expect(text(result)).not.toContain(ENTRY_PW);
  });

  it('connects with the stored login the user picked, read from the vault', async () => {
    await invoke('rdp_connect', { sessionId: 'win', vaultId: 'lin-A', entryId: 'win', credentialId: 'cred-1' });

    expect(state.rdp[0]).toMatchObject({ host: 'win.lan', username: 'admin', password: PICKED_PW, domain: 'ADMIN' });
  });

  it('ignores a login and an address the window sends for an entry', async () => {
    await invoke('rdp_connect', {
      sessionId: 'win', vaultId: 'lin-A', entryId: 'win', host: 'elsewhere.example', port: 1, username: 'x', password: 'from-window', domain: 'D',
    });

    expect(state.rdp[0]).toMatchObject({ host: 'win.lan', port: 3389, username: '', password: ENTRY_PW, domain: 'CORP' });
  });

  it('uses what the user typed for a quick connect', async () => {
    await invoke('rdp_connect', { sessionId: 'q', host: 'typed.lan', port: 3390, username: 'me', password: 'typed-pw' });

    expect(state.rdp[0]).toMatchObject({ host: 'typed.lan', port: 3390, username: 'me', password: 'typed-pw' });
  });

  it('refuses an entry the plan has locked, before anything connects', async () => {
    maxConnections = 0;

    await expect(invoke('rdp_connect', { sessionId: 'win', vaultId: 'lin-A', entryId: 'win' })).rejects.toThrow('This entry is locked.');
    expect(state.rdp).toEqual([]);
  });
});
