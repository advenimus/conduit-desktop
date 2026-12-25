// @vitest-environment node
// A session an agent closes is gone from the window too. connection_close takes the app's one close
// path (which tells the window, see state-close-sessions.test.ts); closing a web session tells it here.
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
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [], closeSession: (id: string) => closed.push(id) },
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

describe('a session an agent closes', () => {
  it('is closed through the app\'s one session close', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null });
    const sessionId = (opened.payload as { session_id: string }).session_id;
    const closing = await call('ConnectionClose', { id: sessionId });
    expect(closing.payload).toEqual({ success: true });
    expect(state.closed).toEqual([sessionId]);
  });

  it('that will not close is reported to the agent', async () => {
    state.closeSessions = async () => {
      throw new Error('helper gone');
    };
    const closing = await call('ConnectionClose', { id: 'rdp-1' });
    expect(closing.payload).toMatchObject({ code: 'CLOSE_ERROR' });
  });

  it('is a web session: closed, and the window is told to drop its tab', async () => {
    const closing = await call('WebSessionClose', { session_id: 'web-1' });
    expect(closing.payload).toEqual({ success: true });
    expect(state.closed).toEqual(['web-1']);
    expect(sent).toEqual([['session:closed', { sessionId: 'web-1' }]]);
  });
});
