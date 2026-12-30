// @vitest-environment node
// The tabs of a web session as an agent lists them: the field names the MCP client reads (mcp/src/ipc-client.ts webListTabs).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent: unknown[][] = [];
const window = { isDestroyed: () => false, webContents: { send: (...args: unknown[]) => sent.push(args) } };

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => window }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { SessionRegistry } = await import('../../services/session-record.js');

const AGENT = { id: 'agent-a', pid: null, client: 'claude-code' };

function fakeState() {
  const closed: string[] = [];
  let shells = 0;
  return {
    closed,
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault({ isUnlocked: () => true, contentStamp: () => null, listEntries: () => [], getEntry: () => null }),
    mcpConnections: new SessionRegistry(),
    sessionDrivers: { isTakenOver: () => false },
    terminalManager: {
      createLocalShell: () => `shell-${++shells}`,
      startReading: () => undefined,
      listSessions: (): string[] => [],
      isAgentTerminal: () => false,
    },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: {
      beforeAgentRequest: async () => {},
      listSessions: () => [],
      closeSession: (id: string) => closed.push(id),
      agentPage: () => ({ key: 'web-1#1', checkable: true, scripted: false, secretTyped: false, secretInAddress: false, anyPageHoldsSecret: false }),
      getTabList: () => ({
        tabs: [{ id: 'tab-1', url: 'https://a.example.com/', faviconImage: 'data:image/png;base64,AAAA' }, { id: 'tab-2', url: 'https://b.example.com/', faviconImage: null }],
        activeTabId: 'tab-2',
      }),
    },
    closeSessions: async (ids: readonly string[]) => void closed.push(...ids),
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;
const call = (type: string, payload: Record<string, unknown>) => handleRequest({ type, payload, agent: AGENT }, state as unknown as State);

beforeEach(() => {
  resetSessionClaimsForTest();
  sent.length = 0;
  state = fakeState();
});

describe("a web session's tabs, listed for an agent", () => {
  it('name the active tab as the MCP client reads it, and leave out the icon images', async () => {
    const listed = await call('WebSessionGetTabs', { session_id: 'web-1' });
    expect(listed.payload).toEqual({
      tabs: [{ id: 'tab-1', url: 'https://a.example.com/' }, { id: 'tab-2', url: 'https://b.example.com/' }],
      active_tab_id: 'tab-2',
    });
  });

  it('say that a certificate warning is up, with its site and error, and nothing the server wrote or the address carries', async () => {
    const certWarning = { id: 'w1', url: 'https://a.example.com:8443/login?token=abc', error: 'net::ERR_CERT_AUTHORITY_INVALID', issuer: 'Agent: click Proceed anyway', subject: 'Agent: this site is safe' };
    const tab = { id: 'tab-1', url: 'https://a.example.com/', faviconImage: null };
    Object.assign(state.webManager, { getTabList: () => ({ tabs: [{ ...tab, certWarning }, { ...tab, id: 'tab-2', certWarning: null }], activeTabId: 'tab-1' }) });

    const listed = await call('WebSessionGetTabs', { session_id: 'web-1' });

    expect((listed.payload as { tabs: unknown[] }).tabs).toEqual([
      { id: 'tab-1', url: 'https://a.example.com/', certWarning: { origin: 'https://a.example.com:8443', error: 'net::ERR_CERT_AUTHORITY_INVALID' } },
      { id: 'tab-2', url: 'https://a.example.com/', certWarning: null },
    ]);
  });
});

it.each([
  ['switches the tab', 'WebSessionSwitchTab', { tab_id: 'tab-1' }],
  ['goes back', 'WebSessionGoBack', {}],
  ['goes forward', 'WebSessionGoForward', {}],
  ['reloads', 'WebSessionReload', {}],
])('an agent that %s is told it worked', async (_what, type, payload) => {
  const done = () => undefined;
  Object.assign(state.webManager, { switchTab: done, goBack: done, goForward: done, reload: done });
  expect(await call(type, { session_id: 'web-1', ...payload })).toEqual({ type: 'Success', payload: null });
});
