// @vitest-environment node
// On the socket: a request sent with a chat's session token runs only under the pass the user's
// answer in that chat opened; without one it asks in the chat first. The secret typing rule still
// asks on top, and a chat that ended runs nothing more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings: Record<string, unknown> = {};

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }) }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');

const AGENT = { id: 'chat-agent', pid: 101, client: 'claude-code' };
const CHAT = { id: 'chat-1', name: 'Patch the web servers' };
const SECRET_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VAULT_ID = '/vaults/work.conduit';

function fakeState() {
  const ran: string[] = [];
  const vault = {
    isUnlocked: () => true,
    listEntries: () => [],
    getEntryMeta: (id: string) => ({ name: `entry ${id}`, config: {} }),
    getCredential: () => ({ id: SECRET_ID, name: 'root', password: 'hunter2-value', username: null, domain: null }),
  };
  const mcpConnections = new Map([['manual', { name: 'SSH manual', origin: { openedBy: { kind: 'manual' } } }]]);
  const takenOver = new Set<string>();
  return {
    ran,
    takeOver: (id: string) => takenOver.add(id),
    sessionDrivers: { isTakenOver: (id: string) => takenOver.has(id) },
    approvalQueue: new ApprovalQueue(),
    vault,
    openVaults: oneOpenVault(vault),
    mcpConnections: { get: (id: string) => mcpConnections.get(id), values: () => mcpConnections.values(), delete: () => {} },
    terminalManager: {
      listSessions: (): string[] => [],
      isAgentTerminal: () => false,
      isConnected: () => false,
      write: (id: string) => ran.push(`write ${id}`),
      sendKeys: async (id: string, data: Uint8Array) => {
        ran.push(`keys ${id} ${new TextDecoder().decode(data)}`);
        return { content: '' };
      },
    },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;
let token: string;
let book: ReturnType<typeof toolCallPasses.register>;

const call = (type: string, payload: Record<string, unknown>, from = token) =>
  handleRequest({ type, payload, agent: AGENT, token: from }, state as unknown as State);

async function nextQuestion() {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
  return state.approvalQueue.listPending()[0];
}

beforeEach(() => {
  resetSessionClaimsForTest();
  for (const key of Object.keys(settings)) delete settings[key];
  settings.allow_external_agents = false;
  settings.external_agent_mode = 'full_auto';
  state = fakeState();
  token = agentSessionTokens.issue();
  book = toolCallPasses.register(token, () => CHAT);
});

afterEach(() => {
  chatApprovals.end(CHAT.id);
  state.approvalQueue.denyAll(null);
  book.release();
  agentSessionTokens.revoke(token);
});

describe("a chat's requests on the socket", () => {
  it('run at once under the pass the answer in the chat opened', async () => {
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_send_keys', vaultId: VAULT_ID, targetId: 'manual' });
    expect((await call('TerminalWrite', { session_id: 'manual', data: [108, 115] })).type).toBe('Success');
    expect(state.ran).toEqual(['write manual']);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('ask in the chat before running when no pass covers them', async () => {
    const result = call('TerminalWrite', { session_id: 'manual', data: [108, 115] });
    const question = await nextQuestion();
    expect(question).toMatchObject({ chat: CHAT, vault: { id: VAULT_ID }, detail: { tool: 'terminal_send_keys', target: 'SSH manual', summary: 'ls' } });
    expect(state.ran).toEqual([]);
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await result).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(state.ran).toEqual([]);
  });

  it('still ask by the secret typing rule under a pass, in the chat', async () => {
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_send_keys', vaultId: VAULT_ID, targetId: 'manual' });
    const typed = `echo {{cred:${SECRET_ID}}}`;
    const result = call('TerminalSendKeys', { session_id: 'manual', data: Array.from(new TextEncoder().encode(typed)) });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', chat: CHAT, detail: { type: 'type_secret' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await result).type).toBe('Error');
    expect(state.ran).toEqual([]);
  });

  it('ask in the chat before a secret is revealed, once', async () => {
    const reading = call('CredentialGet', { id: SECRET_ID, reveal: true, purpose: 'log in' });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', chat: CHAT, detail: { type: 'reveal' } });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await reading).payload).toMatchObject({ revealed: true });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('are refused once the chat ended, even while its token still works', async () => {
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_send_keys', vaultId: VAULT_ID, targetId: 'manual' });
    book.release();
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] })).payload).toMatchObject({ code: 'CHAT_ENDED' });
    expect(state.ran).toEqual([]);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('are refused at once on a session the user took over, before any question in the chat', async () => {
    state.takeOver('manual');
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] })).payload).toMatchObject({ code: 'SESSION_TAKEN_OVER' });
    book.open({ toolUseId: 'toolu_1', tool: 'terminal_send_keys', vaultId: VAULT_ID, targetId: 'manual' });
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] })).payload).toMatchObject({ code: 'SESSION_TAKEN_OVER' });
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(state.ran).toEqual([]);
  });

  it("run at once when the chat's mode lets them, with no question", async () => {
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    expect((await call('TerminalWrite', { session_id: 'manual', data: [108, 115] })).type).toBe('Success');
    expect(state.ran).toEqual(['write manual']);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it("ask, offering This asset in this chat, when the chat's mode asks; the answer covers the next one", async () => {
    chatApprovals.begin(CHAT.id, 'ask_for_changes', () => {});
    const first = call('TerminalWrite', { session_id: 'manual', data: [108, 115] });
    const question = await nextQuestion();
    expect(question).toMatchObject({ chat: CHAT, mode: 'ask_for_changes', choices: ['once', 'asset_in_chat', 'deny'] });
    state.approvalQueue.answer(question.request_id, { choice: 'asset_in_chat' });
    expect((await first).type).toBe('Success');
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] })).type).toBe('Success');
    expect(state.ran).toEqual(['write manual', 'write manual']);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('still ask by the secret typing rule in Full auto, in the chat', async () => {
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    const typed = `echo {{cred:${SECRET_ID}}}`;
    const result = call('TerminalSendKeys', { session_id: 'manual', data: Array.from(new TextEncoder().encode(typed)) });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', chat: CHAT, choices: ['once', 'deny'], detail: { type: 'type_secret' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await result).type).toBe('Error');
    expect(state.ran).toEqual([]);
  });

  it("leave a terminal chat to the external agent approval mode: no pass, no chat card", async () => {
    settings.external_agent_mode = 'ask_for_changes';
    const terminal = agentSessionTokens.forTerminalChat('Claude terminal chat');
    const result = call('TerminalWrite', { session_id: 'manual', data: [120] }, terminal.env.CONDUIT_AGENT_TOKEN);
    const question = await nextQuestion();
    expect(question).toMatchObject({ chat: null, agent_name: 'Claude terminal chat', detail: { tool: 'terminal_send_keys' } });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await result).type).toBe('Success');
    terminal.release();
  });

  it("refuse a chat's session token whose chat has no approvals in this app, without asking", async () => {
    const other = agentSessionTokens.issue();
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] }, other)).payload).toMatchObject({ code: 'CHAT_NOT_READY' });
    expect(state.approvalQueue.listPending()).toEqual([]);
    agentSessionTokens.revoke(other);
  });
});
