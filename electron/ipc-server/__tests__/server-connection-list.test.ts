// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
// These calls come from external agents, so the switch is on.
// Full auto, so the external agent approval mode asks nothing here.
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest, sessionClaims } = await import('../agent-sessions.js');

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22, config: {} },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'win', port: null, config: {} },
  { id: 'e-site', name: 'Router admin', entry_type: 'web', host: 'https://router.lan', port: null, config: {} },
  { id: 'e-cred', name: 'Admin login', entry_type: 'credential', host: null, port: null, config: {} },
];

const PERSONAL = { kind: 'personal', vaultId: 'lin-mine' } as const;
const MINE = { id: 'lin-mine', name: 'mine' };
const manual = { kind: 'manual' } as const;
const agentA = { kind: 'external_agent', agent: { id: 'agent-a', pid: 101, client: 'claude-code' } } as const;

function record(id: string, type: string, name: string, host: string | null, port: number | null, origin: unknown, createdAt = 1) {
  return { session_id: id, name, connection_type: type, host, port, status: 'connected', created_at: createdAt, origin };
}

function fakeState() {
  const terminals = new Set<string>();
  const rdp = new Set<string>();
  const web: Array<{ id: string; url: string; title: string; state: string; entryId?: string }> = [];
  const mcpConnections = new Map<string, ReturnType<typeof record>>();
  return {
    terminals,
    rdp,
    web,
    mcpConnections,
    openVaults: oneOpenVault({ isUnlocked: () => true, contentStamp: () => null, listEntries: () => ENTRIES }, '/vaults/mine.conduit', 'lin-mine'),
    terminalManager: {
      listSessions: () => [...terminals],
      isAgentTerminal: () => false,
      isConnected: (id: string) => terminals.has(id),
    },
    rdpManager: { get: (id: string) => (rdp.has(id) ? { isConnected: () => true } : undefined) },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => web },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

// The list comes with the open vaults it skipped, as entry and credential lists do.
const list = async () =>
  ((await handleRequest({ type: 'ConnectionList', payload: {} }, state as unknown as State)).payload as { connections: Array<Record<string, unknown>> }).connections;

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
  sessionClaims(state as never, { isProcessAlive: () => true });
});

describe('ConnectionList (pinned before the session record change)', () => {
  it('lists a manual SSH session, an agent RDP session, a local shell, a web session and the saved entries', async () => {
    state.terminals.add('ssh-1').add('shell-1');
    state.rdp.add('e-rdp');
    state.mcpConnections.set('ssh-1', record('ssh-1', 'ssh', 'Web server', '10.0.0.5', 22, { vault: PERSONAL, entryId: 'e-ssh', openedBy: manual }));
    state.mcpConnections.set('e-rdp', record('e-rdp', 'rdp', 'Windows box', 'win', 3389, { vault: PERSONAL, entryId: 'e-rdp', openedBy: agentA }));
    state.mcpConnections.set('shell-1', record('shell-1', 'local_shell', 'Local Shell', null, null, { vault: PERSONAL, entryId: null, openedBy: manual }));
    state.web.push({ id: 'web-1', url: 'https://router.lan/login', title: 'Router', state: 'connected', entryId: 'e-site' });
    state.mcpConnections.set('web-1', record('web-1', 'web', 'Web router.lan', 'https://router.lan/login', null, { vault: PERSONAL, entryId: 'e-site', openedBy: manual }));

    // The one change from the pinned output: an open web entry is no longer also listed as a
    // disconnected saved entry (open entries are matched by entry id, not by host and port).
    expect(await list()).toEqual([
      { id: 'ssh-1', entry_id: 'e-ssh', name: 'Web server', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected', owner: 'free', vault: MINE },
      { id: 'e-rdp', entry_id: 'e-rdp', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', owner: 'free', vault: MINE },
      { id: 'shell-1', entry_id: null, name: 'Local Shell', connection_type: 'local_shell', host: null, port: null, status: 'connected', owner: 'free', vault: MINE },
      { id: 'web-1', entry_id: 'e-site', name: 'Router', connection_type: 'web', host: 'router.lan', port: 443, status: 'connected', owner: 'free', vault: MINE },
    ]);
  });

  it('names a web page with no title by its host, not by an address that could carry a secret', async () => {
    state.web.push(
      { id: 'web-1', url: 'https://router.lan:8443/login?token=abc', title: '', state: 'connected' },
      { id: 'web-2', url: 'about:blank', title: '', state: 'connected' },
    );

    const listed = await list();

    expect(listed.filter((c) => c.connection_type === 'web' && c.status === 'connected').map((c) => c.name)).toEqual(['router.lan', 'about:blank']);
  });

  it('lists a session that ended as its saved entry, since an ended session has left the session record', async () => {
    expect((await list()).map((c) => [c.id, c.status])).toEqual([
      ['e-ssh', 'disconnected'],
      ['e-rdp', 'disconnected'],
      ['e-site', 'disconnected'],
    ]);
  });

  it('lists and keeps every session in the session record, as one whose viewer has not connected yet', async () => {
    state.mcpConnections.set('vnc-1', record('vnc-1', 'vnc', 'Screen', 'screen.lan', 5900, { vault: PERSONAL, entryId: null, openedBy: agentA }));

    const listed = await list();

    expect(listed[0]).toMatchObject({ id: 'vnc-1', connection_type: 'vnc', status: 'connected' });
    expect(state.mcpConnections.has('vnc-1')).toBe(true);
  });
});

describe('ConnectionList reads each session\'s entry from its record', () => {
  const SAME_HOST = { id: 'e-ssh-2', name: 'Web server (deploy user)', entry_type: 'ssh', host: '10.0.0.5', port: 22, config: {} };

  it('names the entry a session was opened from when two entries share a host and port', async () => {
    ENTRIES.push(SAME_HOST);
    try {
      state.terminals.add('ssh-2');
      state.mcpConnections.set('ssh-2', record('ssh-2', 'ssh', 'Web server (deploy user)', '10.0.0.5', 22, { vault: PERSONAL, entryId: 'e-ssh-2', openedBy: manual }));

      const listed = await list();

      expect(listed.find((c) => c.id === 'ssh-2')?.entry_id).toBe('e-ssh-2');
      expect(listed.find((c) => c.id === 'e-ssh')).toMatchObject({ status: 'disconnected' });
      expect(listed.some((c) => c.id === 'e-ssh-2')).toBe(false);
    } finally {
      ENTRIES.pop();
    }
  });

  it('gives a server the agent typed in no entry, even when an entry has the same host and port', async () => {
    state.terminals.add('ssh-typed');
    state.mcpConnections.set('ssh-typed', record('ssh-typed', 'ssh', 'SSH 10.0.0.5', '10.0.0.5', 22, { vault: PERSONAL, entryId: null, openedBy: agentA }));

    const listed = await list();

    expect(listed.find((c) => c.id === 'ssh-typed')?.entry_id).toBeNull();
    expect(listed.find((c) => c.id === 'e-ssh')).toMatchObject({ status: 'disconnected' });
  });

  it('reads a web session\'s entry from its record', async () => {
    state.web.push({ id: 'web-1', url: 'https://router.lan/login', title: 'Router', state: 'connected' });
    state.mcpConnections.set('web-1', record('web-1', 'web', 'Web router.lan', 'https://router.lan/login', null, { vault: PERSONAL, entryId: 'e-site', openedBy: manual }));

    const listed = await list();

    expect(listed.find((c) => c.id === 'web-1')?.entry_id).toBe('e-site');
    expect(state.mcpConnections.has('web-1')).toBe(true);
  });
});
