// @vitest-environment node
// On the socket: a request sent with the token of a chat limited to chosen vaults reaches only
// those vaults, whatever the chat's provider sends. Another vault, a session opened from one, and
// its assets in lists are out of reach; a change of reach holds from the next request.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }) }));

const { handleRequest } = await import('../server.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { conduitChatToken } = await import('./conduit-chat-token.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatReaches } = await import('../../services/chats/chat-reach.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');

const AGENT = { id: 'chat-agent', pid: 101, client: 'claude-code' };
const CHAT = { id: 'chat-reach-1', name: 'Check the clinic' };
const ONLY_WORK = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } as const;

function vaultOf(file: string, entries: { id: string; name: string }[]) {
  const full = entries.map((e) => ({ ...e, entry_type: 'ssh', host: `${e.name}.lan`, port: 22, created_at: '', updated_at: '' }));
  return {
    isUnlocked: () => true,
    getFilePath: () => file,
    contentStamp: () => null,
    listEntries: () => full,
    getEntryMeta: (id: string) => {
      const entry = full.find((e) => e.id === id);
      if (!entry) throw new Error('Entry not found');
      return entry;
    },
    getEntry: (id: string) => full.find((e) => e.id === id) ?? null,
  };
}

function fakeState() {
  const ran: string[] = [];
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vaultOf>>();
  openVaults.open({ id: 'lin-work', kind: 'personal', vault: vaultOf('/v/Work.conduit', [{ id: 'e-work', name: 'web-01' }]) });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: vaultOf('/v/clinic.conduit', [{ id: 'e-clinic', name: 'pacs-01' }]), name: 'Clinic', teamId: 't1' });
  const mcpConnections = new SessionRegistry();
  const session = (id: string, vault: { kind: 'personal' | 'team'; vaultId: string } | null) =>
    mcpConnections.register({ session_id: id, name: `SSH ${id}`, connection_type: 'ssh', host: `${id}.lan`, port: 22, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy: MANUAL } });
  session('s-work', { kind: 'personal', vaultId: 'lin-work' });
  session('s-clinic', { kind: 'team', vaultId: 'tv-clinic' });
  return {
    ran,
    openVaults,
    mcpConnections,
    approvalQueue: new ApprovalQueue(),
    sessionDrivers: { isTakenOver: () => false },
    terminalManager: {
      listSessions: (): string[] => [],
      isAgentTerminal: () => false,
      isConnected: () => true,
      sendKeys: async (id: string) => ran.push(`write ${id}`),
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

const call = (type: string, payload: Record<string, unknown>, from: string = token) =>
  handleRequest({ type, payload, agent: AGENT, token: from }, state as unknown as State);

/** Answers each question the chat asks with Once, so only the reach decides. */
function allowEverything(): () => void {
  const timer = setInterval(() => {
    for (const q of state.approvalQueue.listPending()) state.approvalQueue.answer(q.request_id, { choice: 'once' });
  }, 1);
  return () => clearInterval(timer);
}

let stopAllowing: () => void;

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
  token = agentSessionTokens.issue();
  book = toolCallPasses.register(token, () => CHAT);
  chatReaches.begin(CHAT.id, ONLY_WORK);
  stopAllowing = allowEverything();
});

afterEach(() => {
  stopAllowing();
  state.approvalQueue.denyAll(null);
  book.release();
  agentSessionTokens.revoke(token);
  chatReaches.end(CHAT.id);
});

const idsOf = (response: { payload: unknown }) => (response.payload as { entries?: { id: string }[] }).entries?.map((e) => e.id) ?? response.payload;
const codeOf = (response: { payload: unknown }) => (response.payload as { code?: string }).code;

describe("a limited chat's requests on the socket", () => {
  it('are refused for a vault outside its reach, before anything is asked or read', async () => {
    stopAllowing();
    const response = await call('EntryGetInfo', { id: 'e-clinic', vault: 'Clinic' });
    expect(codeOf(response)).toBe('VAULT_OUT_OF_REACH');
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('are refused for a vault outside its reach before a call that asks for itself asks, as revealing a secret does', async () => {
    stopAllowing();
    const response = await call('CredentialGet', { id: 'e-clinic', reveal: true, purpose: 'log in', vault: 'Clinic' });
    expect(codeOf(response)).toBe('VAULT_OUT_OF_REACH');
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('are refused for a vault outside its reach in Full auto too, where the vault in reach runs without asking', async () => {
    stopAllowing();
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    try {
      expect(codeOf(await call('EntryList', { vault: 'Clinic' }))).toBe('VAULT_OUT_OF_REACH');
      expect(idsOf(await call('EntryList', { vault: 'Work' }))).toEqual(['e-work']);
      expect(state.approvalQueue.listPending()).toEqual([]);
    } finally {
      chatApprovals.end(CHAT.id);
    }
  });

  it('read the vault in its reach, named or not', async () => {
    for (const payload of [{}, { vault: 'Work' }, { vault: 'lin-work' }]) {
      expect(idsOf(await call('EntryList', payload))).toEqual(['e-work']);
    }
  });

  it('list only the assets of the vaults in its reach, and name the vault they left out', async () => {
    const entries = await call('EntryList', {});
    expect((entries.payload as { entries: { id: string }[] }).entries.map((e) => e.id)).toEqual(['e-work']);
    expect((entries.payload as { skipped_vaults: unknown[] }).skipped_vaults).toEqual([{ id: 'tv-clinic', name: 'Clinic', reason: 'outside_chat_reach' }]);
    const found = await call('EntrySearch', { query: '01' });
    expect((found.payload as { entries: { id: string }[] }).entries.map((e) => e.id)).toEqual(['e-work']);
  });

  it('list only the sessions of the vaults in its reach', async () => {
    const listed = await call('ConnectionList', {});
    const ids = (listed.payload as { connections: { id: string }[] }).connections.map((c) => c.id);
    expect(ids).toEqual(['s-work', 'e-work']);
    expect((listed.payload as { skipped_vaults: unknown[] }).skipped_vaults).toEqual([{ id: 'tv-clinic', name: 'Clinic', reason: 'outside_chat_reach' }]);
  });

  it('cannot act in a session opened from a vault outside its reach, which stays open', async () => {
    const response = await call('TerminalWrite', { session_id: 's-clinic', data: [108] });
    expect(codeOf(response)).toBe('VAULT_OUT_OF_REACH');
    expect(state.ran).toEqual([]);
    expect(state.mcpConnections.get('s-clinic')).toBeDefined();
    expect((await call('TerminalWrite', { session_id: 's-work', data: [108] })).type).toBe('Success');
    expect(state.ran).toEqual(['write s-work']);
  });

  it('follow a change of reach from the next request', async () => {
    chatReaches.set(CHAT.id, { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] });
    expect(idsOf(await call('EntryList', { vault: 'Clinic' }))).toEqual(['e-clinic']);
    expect(codeOf(await call('TerminalWrite', { session_id: 's-work', data: [108] }))).toBe('VAULT_OUT_OF_REACH');
    expect(state.ran).toEqual([]);
    chatReaches.set(CHAT.id, { kind: 'all' });
    expect((await call('TerminalWrite', { session_id: 's-clinic', data: [108] })).type).toBe('Success');
  });

  it('reach a vault opened later only when the chat reaches every open vault', async () => {
    state.openVaults.open({ id: 'tv-later', kind: 'team', vault: vaultOf('/v/later.conduit', [{ id: 'e-later', name: 'later-01' }]), name: 'Later', teamId: 't1' });
    expect(codeOf(await call('EntryGetInfo', { id: 'e-later', vault: 'Later' }))).toBe('VAULT_OUT_OF_REACH');
    chatReaches.set(CHAT.id, { kind: 'all' });
    expect(idsOf(await call('EntryList', { vault: 'Later' }))).toEqual(['e-later']);
  });

  it('leave a request that is not from a chat to every open vault', async () => {
    const other = conduitChatToken();
    expect(idsOf(await call('EntryList', { vault: 'Clinic' }, other.token))).toEqual(['e-clinic']);
    other.end();
  });
});
