// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest, sessionClaims } = await import('../agent-sessions.js');

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22, config: {} },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'win', port: null, config: {} },
  { id: 'e-site', name: 'Router admin', entry_type: 'web', host: 'https://router.lan', port: null, config: {} },
  { id: 'e-cred', name: 'Admin login', entry_type: 'credential', host: null, port: null, config: {} },
];

const PERSONAL = { kind: 'personal', path: '/vaults/mine.conduit' } as const;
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
    getActiveVault: () => ({ isUnlocked: () => true, listEntries: () => ENTRIES }),
    terminalManager: {
      listSessions: () => [...terminals],
      isAgentTerminal: () => false,
      isConnected: (id: string) => terminals.has(id),
    },
    rdpManager: { get: (id: string) => (rdp.has(id) ? { isConnected: () => true } : undefined) },
    vncManager: { get: () => undefined },
    webManager: { listSessions: () => web },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const list = async () =>
  (await handleRequest({ type: 'ConnectionList', payload: {} }, state as unknown as State)).payload as Array<Record<string, unknown>>;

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

    expect(await list()).toEqual([
      { id: 'ssh-1', entry_id: 'e-ssh', name: 'Web server', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected', owner: 'free' },
      { id: 'e-rdp', entry_id: 'e-rdp', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', owner: 'free' },
      { id: 'shell-1', entry_id: null, name: 'Local Shell', connection_type: 'local_shell', host: null, port: null, status: 'connected', owner: 'free' },
      { id: 'web-1', entry_id: 'e-site', name: 'Router', connection_type: 'web', host: 'router.lan', port: 443, status: 'connected', owner: 'free' },
      { id: 'e-site', entry_id: 'e-site', name: 'Router admin', connection_type: 'web', host: 'https://router.lan', port: null, status: 'disconnected' },
    ]);
  });

  it('drops a session whose connection has closed and lists its entry as saved', async () => {
    state.mcpConnections.set('ssh-gone', record('ssh-gone', 'ssh', 'Web server', '10.0.0.5', 22, { vault: PERSONAL, entryId: 'e-ssh', openedBy: manual }));

    const listed = await list();

    expect(listed.map((c) => [c.id, c.status])).toEqual([
      ['e-ssh', 'disconnected'],
      ['e-rdp', 'disconnected'],
      ['e-site', 'disconnected'],
    ]);
    expect(state.mcpConnections.has('ssh-gone')).toBe(false);
  });
});
