// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
// These calls come from external agents, so the switch is on.
// Full auto, so the external agent approval mode asks nothing here.
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { conduitChatToken } = await import('./conduit-chat-token.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { SessionEnds, followSessionEnds } = await import('../../services/session-ends.js');


const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const PERSONAL = { kind: 'personal', vaultId: 'lin-mine' };
const BY_AGENT = { kind: 'external_agent', agent: AGENT };

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22, credential_id: null, config: {} },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'win', port: null, credential_id: null, config: {} },
  { id: 'e-vnc', name: 'Mac mini', entry_type: 'vnc', host: 'mini', port: null, credential_id: null, config: {} },
  { id: 'e-cmd', name: 'Restart service', entry_type: 'command', host: null, port: null, credential_id: null, config: { command: 'true', runAsMode: 'current' } },
];

const getEntry = (id: string) => {
  const e = ENTRIES.find((x) => x.id === id);
  if (!e) throw new Error('not found');
  return e;
};

function fakeState() {
  const selected = {
    isUnlocked: (): boolean => true,
    getFilePath: () => '/vaults/mine.conduit',
    contentStamp: () => null,
    listEntries: () => ENTRIES,
    getEntry,
    getEntryMeta: getEntry,
    resolveCredential: () => null,
  };
  const held = { id: 'lin-mine', kind: 'personal', vault: selected, name: null, teamId: null, lockReason: null };
  const pageEnds = new SessionEnds();
  return {
    mcpConnections: new SessionRegistry(),
    openVaults: { list: (kind?: string) => (kind === 'team' ? [] : [held]), get: (id: string) => (id === held.id ? held : null) },
    selected,
    terminalManager: {
      createLocalShell: () => 'shell-1',
      createSshSession: async () => 'ssh-1',
      startReading: () => undefined,
      listSessions: () => [],
      isAgentTerminal: () => false,
    },
    rdpManager: {
      get: () => undefined,
      create: () => ({ connect: async () => undefined, getDimensions: () => ({ width: 1, height: 1 }) }),
    },
    vncManager: {
      get: () => undefined,
      create: async () => undefined,
      connect: async () => undefined,
      getOrThrow: () => ({ getDimensions: () => ({ width: 1, height: 1 }) }),
    },
    sessionDrivers: { isTakenOver: () => false },
    webManager: { beforeAgentRequest: async () => {},
      listSessions: () => [],
      createSession: vi.fn((..._args: unknown[]) => 'web-1'),
      createWebview: vi.fn(async (..._args: unknown[]) => undefined),
      navigate: vi.fn(async (..._args: unknown[]) => undefined),
      createTab: vi.fn((..._args: unknown[]) => 'tab-1'),
      closeSession: (id: string) => pageEnds.report(id, {}),
      onSessionEnded: (listener: (id: string) => void) => pageEnds.on(listener),
    },
    commandExecutor: {
      recordsWhileRunning: [] as unknown[],
      execute(): unknown {
        this.recordsWhileRunning = [...state.mcpConnections.values()];
        return { isRunning: false, exitCode: 0, status: 'completed', getOutput: () => 'ok', on: () => undefined, cancel: () => undefined };
      },
      close: () => undefined,
    },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const call = (type: string, payload: Record<string, unknown>, agent?: unknown) =>
  handleRequest({ type, payload, agent }, state as unknown as State);

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
  followSessionEnds(state.mcpConnections, [state.webManager]);
});

describe('agent-opened sessions record where they came from', () => {
  it('a local shell records no vault, no entry, and the agent that opened it', async () => {
    await call('LocalShellCreate', { shell_type: null }, AGENT);

    expect([...state.mcpConnections.values()].map((r) => [r.session_id, r.origin])).toEqual([
      ['shell-1', { vault: null, entryId: null, openedBy: { kind: 'external_agent', agent: AGENT } }],
    ]);
  });

  it('a server the agent typed in with no vault secret records no vault and no entry', async () => {
    await call('ConnectionOpen', { connection_type: 'ssh', host: '10.0.0.5', port: 22, credential_id: null, username: 'root', password: 'pw' }, AGENT);

    expect(state.mcpConnections.get('ssh-1')?.origin).toEqual({ vault: null, entryId: null, openedBy: { kind: 'external_agent', agent: AGENT } });
  });

  it.each([
    ['rdp', { connection_type: 'rdp', host: 'win', port: 3389, credential_id: null, username: 'Administrator', password: 'pw' }],
    ['vnc', { connection_type: 'vnc', host: 'mini', port: 5900, credential_id: null, username: null, password: 'pw' }],
  ])('a %s server the agent typed in with no vault secret records no vault and no entry', async (_kind, payload) => {
    const res = await call('ConnectionOpen', payload, AGENT);
    const id = (res.payload as { session_id: string }).session_id;

    expect(state.mcpConnections.get(id)?.origin).toEqual({ vault: null, entryId: null, openedBy: BY_AGENT });
  });

  it.each(['e-ssh', 'e-rdp', 'e-vnc'])('opening entry %s records that entry', async (entryId) => {
    const res = await call('ConnectionOpenEntry', { entry_id: entryId }, AGENT);
    const id = (res.payload as { session_id: string }).session_id;

    expect([...state.mcpConnections.values()].map((r) => [r.session_id, r.origin])).toEqual([
      [id, { vault: PERSONAL, entryId, openedBy: BY_AGENT }],
    ]);
  });

  it('a caller that sent no identity is recorded as an unidentified external agent', async () => {
    await call('LocalShellCreate', { shell_type: null });

    expect(state.mcpConnections.get('shell-1')?.origin.openedBy).toEqual({ kind: 'external_agent', agent: null });
  });

  it('opens no local shell for a Conduit chat while no vault is open', async () => {
    state.selected.isUnlocked = () => false;
    const chat = conduitChatToken();
    const res = await handleRequest({ type: 'LocalShellCreate', payload: { shell_type: null }, agent: AGENT, token: chat.token }, state as unknown as State);
    chat.end();
    expect(res.payload).toMatchObject({ code: 'VAULT_LOCKED' });
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a web page the agent opens records no vault and no entry, and closing it drops the record', async () => {
    await call('WebSessionCreate', { url: 'https://example.com', user_agent: null }, AGENT);
    expect([...state.mcpConnections.values()].map((r) => [r.session_id, r.connection_type, r.origin])).toEqual([
      ['web-1', 'web', { vault: null, entryId: null, openedBy: BY_AGENT }],
    ]);

    await call('WebSessionClose', { session_id: 'web-1' }, AGENT);
    expect(state.mcpConnections.size).toBe(0);
  });

  it('a web page the agent opens with no window uses the built-in Chromium engine, whatever engine is asked for or set', async () => {
    await call('WebSessionCreate', { url: 'https://example.com', user_agent: null, engine: 'webview2' }, AGENT);
    expect(state.webManager.createSession.mock.calls.map((c) => c[4])).toEqual(['chromium']);
    expect(state.webManager.createWebview.mock.calls.map((c) => c[5])).toEqual([{ shown: false }]);
  });

  it('a command entry the agent runs is recorded while it runs, then dropped', async () => {
    await call('CommandExecute', { entry_id: 'e-cmd', timeout_ms: 1000 }, AGENT);

    expect(state.commandExecutor.recordsWhileRunning).toEqual([
      expect.objectContaining({ connection_type: 'command', name: 'Restart service', origin: { vault: PERSONAL, entryId: 'e-cmd', openedBy: BY_AGENT } }),
    ]);
    expect(state.mcpConnections.size).toBe(0);
  });
});

describe('pages an agent opens', () => {
  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'conduit://auth/callback#x', 'data:text/html,hi', 'chrome://gpu', 'not a url'])(
    'are web pages only: %s is refused everywhere a page opens',
    async (url) => {
      for (const [type, payload] of [
        ['WebSessionCreate', { url, user_agent: null }],
        ['WebSessionNavigate', { session_id: 'web-1', url }],
        ['WebSessionCreateTab', { session_id: 'web-1', url }],
      ] as const) {
        const res = await call(type, payload, AGENT);
        expect(res).toMatchObject({ type: 'Error', payload: { code: 'INVALID_ARGUMENT' } });
      }
      expect(state.webManager.createSession).not.toHaveBeenCalled();
      expect(state.webManager.navigate).not.toHaveBeenCalled();
      expect(state.webManager.createTab).not.toHaveBeenCalled();
    },
  );

  it('opens http and https pages, and a new tab with no address', async () => {
    await call('WebSessionCreate', { url: 'http://printer.lan/', user_agent: null }, AGENT);
    await call('WebSessionNavigate', { session_id: 'web-1', url: 'https://example.com/a' }, AGENT);
    await call('WebSessionCreateTab', { session_id: 'web-1' }, AGENT);
    expect(state.webManager.createSession).toHaveBeenCalledTimes(1);
    expect(state.webManager.navigate).toHaveBeenCalledTimes(1);
    expect(state.webManager.createTab).toHaveBeenCalledTimes(1);
  });
});
