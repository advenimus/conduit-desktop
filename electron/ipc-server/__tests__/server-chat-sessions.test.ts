// @vitest-environment node
// On the socket: a session a chat opens belongs to that chat. Another chat, or an outside agent,
// cannot act in it; reading it is still allowed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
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
const CHAT_B = { id: 'chat-b', name: 'Check the backups' };
const AGENT_A = { id: 'agent-a', pid: null, client: 'claude-code' };
const AGENT_B = { id: 'agent-b', pid: null, client: 'claude-code' };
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
    contentStamp: () => null,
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
});

afterEach(() => {
  for (const { token, book } of chats.splice(0)) {
    book.release();
    agentSessionTokens.revoke(token);
  }
});

describe('a session a chat opens', () => {
  it('records the chat that owns it', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null }, AGENT_A, chat(CHAT_A));
    const sessionId = (opened.payload as { session_id: string }).session_id;
    expect(state.mcpConnections.get(sessionId)?.origin.openedBy).toEqual({ kind: 'chat', chat: CHAT_A, agent: AGENT_A });
  });

  it('cannot be acted in by another chat, which is told whose it is, before any question', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null }, AGENT_A, chat(CHAT_A));
    const sessionId = (opened.payload as { session_id: string }).session_id;
    const refused = await call('TerminalWrite', { session_id: sessionId, data: [120] }, AGENT_B, chat(CHAT_B));
    expect(refused.payload).toMatchObject({ code: 'SESSION_OF_ANOTHER_CHAT', reason: 'other_chat' });
    expect((refused.payload as { message: string }).message).toContain('Patch the web servers');
    expect(state.ran).toEqual([]);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('cannot be acted in by an outside agent', async () => {
    const opened = await call('LocalShellCreate', { shell_type: null }, AGENT_A, chat(CHAT_A));
    const sessionId = (opened.payload as { session_id: string }).session_id;
    const refused = await call('TerminalWrite', { session_id: sessionId, data: [120] }, OUTSIDE);
    expect(refused.payload).toMatchObject({ code: 'SESSION_OF_ANOTHER_CHAT' });
    expect(state.ran).toEqual([]);
  });

  it('is still read by anyone, and acted in by its own chat', async () => {
    const tokenA = chat(CHAT_A);
    const opened = await call('LocalShellCreate', { shell_type: null }, AGENT_A, tokenA);
    const sessionId = (opened.payload as { session_id: string }).session_id;
    expect((await call('TerminalReadBuffer', { session_id: sessionId, lines: 10 }, OUTSIDE)).type).toBe('Success');
    const book = chats[0].book;
    book.open({ toolUseId: 'write', tool: 'terminal_send_keys', vaultId: VAULT_ID, targetId: sessionId });
    const again = await call('TerminalWrite', { session_id: sessionId, data: [120] }, AGENT_A, tokenA);
    expect(again.type).toBe('Success');
    expect(state.ran).toEqual([`read ${sessionId}`, `write ${sessionId}`]);
  });
});

describe('two chats that need the same asset', () => {
  it('each open their own session of a terminal asset', async () => {
    const first = await call('ConnectionOpenEntry', { entry_id: 'e-ssh' }, AGENT_A, chat(CHAT_A));
    const second = await call('ConnectionOpenEntry', { entry_id: 'e-ssh' }, AGENT_B, chat(CHAT_B));
    const ids = [first, second].map((r) => (r.payload as { session_id: string }).session_id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.map((id) => (state.mcpConnections.get(id)?.origin.openedBy as { chat: unknown }).chat)).toEqual([CHAT_A, CHAT_B]);
  });

  it('wait for an asset that takes one connection, and the second chat is told to say so', async () => {
    const first = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, AGENT_A, chat(CHAT_A));
    expect(first.type).toBe('Success');
    const second = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, AGENT_B, chat(CHAT_B));
    expect(second.payload).toMatchObject({ code: 'SESSION_OF_ANOTHER_CHAT', reason: 'other_chat' });
    expect((second.payload as { message: string }).message).toMatch(/one connection at a time.*Tell the user you are waiting/);
    expect(state.mcpConnections.size).toBe(1);
  });

  it('let the same chat have its own one-connection session again', async () => {
    const token = chat(CHAT_A);
    const first = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, AGENT_A, token);
    const again = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, AGENT_A, token);
    expect(again.payload).toMatchObject({ session_id: (first.payload as { session_id: string }).session_id, reused: true });
  });
});
