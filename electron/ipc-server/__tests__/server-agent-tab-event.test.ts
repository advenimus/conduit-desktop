// @vitest-environment node
// The tab event for a session an agent opens names the chat that owns it, so the window puts the
// session under that chat's tab; an outside agent's names none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
const sent: { channel: string; payload: unknown }[] = [];
const window = { isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } };
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => window }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { SessionRegistry } = await import('../../services/session-record.js');

const VAULT_ID = '/vaults/work.conduit';
const CHAT_A = { id: 'chat-a', name: 'Patch the web servers' };
const AGENT_A = { id: 'agent-a', pid: null, client: 'claude-code' };
const OUTSIDE = { id: 'agent-outside', pid: null, client: 'codex-mcp-client' };

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22, credential_id: null, config: {} },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'win', port: null, credential_id: null, config: {} },
];

function getEntry(id: string) {
  const entry = ENTRIES.find((e) => e.id === id);
  if (!entry) throw new Error('not found');
  return entry;
}

function fakeState() {
  const ran: string[] = [];
  let shells = 0;
  const rdp = new Map<string, object>();
  const vault = {
    isUnlocked: () => true,
    listEntries: () => ENTRIES,
    getEntry,
    getEntryMeta: getEntry,
    resolveCredential: () => null,
  };
  return {
    ran,
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault(vault),
    mcpConnections: new SessionRegistry(),
    sessionDrivers: { isTakenOver: () => false },
    terminalManager: {
      createLocalShell: () => `shell-${++shells}`,
      createSshSession: async () => `ssh-${++shells}`,
      startReading: () => undefined,
      listSessions: (): string[] => [],
      isAgentTerminal: () => false,
      sendKeys: async (id: string) => ran.push(`write ${id}`),
      readBuffer: (id: string) => {
        ran.push(`read ${id}`);
        return '';
      },
    },
    rdpManager: {
      get: (id: string) => rdp.get(id),
      create: (id: string) => {
        const session = { connect: async () => undefined, getDimensions: () => ({ width: 1, height: 1 }) };
        rdp.set(id, session);
        return session;
      },
    },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;
const chats: { token: string; book: ReturnType<typeof toolCallPasses.register> }[] = [];

function chat(ref: { id: string; name: string }) {
  const token = agentSessionTokens.issue();
  const book = toolCallPasses.register(token, () => ref);
  chats.push({ token, book });
  // Every tool on any session is allowed, so only the session rules decide.
  for (const tool of ['local_shell_create', 'connection_open_entry', 'terminal_send_keys', 'terminal_read_pane']) {
    for (const targetId of [null, ...ENTRIES.map((e) => e.id)]) {
      book.open({ toolUseId: `${ref.id}-${tool}-${targetId}`, tool, vaultId: VAULT_ID, targetId });
    }
  }
  return token;
}

const call = (type: string, payload: Record<string, unknown>, agent: object, token?: string) =>
  handleRequest({ type, payload, agent, token }, state as unknown as State);

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
  sent.length = 0;
});

afterEach(() => {
  for (const { token, book } of chats.splice(0)) {
    book.release();
    agentSessionTokens.revoke(token);
  }
});

const tabEvents = () => sent.filter((s) => s.channel === 'session:mcp-created').map((s) => s.payload);

describe('the tab event for a session an agent opens', () => {
  it('names the chat whose agent opened a local shell', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null }, AGENT_A, chat(CHAT_A));
    const sessionId = (opened.payload as { session_id: string }).session_id;
    expect(tabEvents()).toEqual([{ sessionId, type: 'local_shell', title: 'Terminal', chatId: CHAT_A.id }]);
  });

  it('names the chat whose agent opened an entry', async () => {
    const opened = await call('ConnectionOpenEntry', { entry_id: 'e-ssh' }, AGENT_A, chat(CHAT_A));
    const sessionId = (opened.payload as { session_id: string }).session_id;
    expect(tabEvents()).toEqual([expect.objectContaining({ sessionId, type: 'ssh', title: 'Web server', chatId: CHAT_A.id })]);
  });

  it('names no chat for an outside agent', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null }, OUTSIDE);
    const sessionId = (opened.payload as { session_id: string }).session_id;
    expect(tabEvents()).toEqual([{ sessionId, type: 'local_shell', title: 'Terminal', chatId: null }]);
  });
});
