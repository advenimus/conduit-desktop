// @vitest-environment node
// On the socket: each vault a chat's request acts in is noted against the chat, so a lock of that
// vault knows the chat uses it. A list across every vault, a refused request and a request of no chat
// note nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }) }));

const { handleRequest } = await import('../server.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatReaches } = await import('../../services/chats/chat-reach.js');
const { chatVaultActs } = await import('../../services/chats/chat-vault-acts.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');

const AGENT = { id: 'chat-agent', pid: 101, client: 'claude-code' };
const CHAT = { id: 'chat-acts-1', name: 'Patch the servers' };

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
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vaultOf>>();
  openVaults.open({ id: 'lin-work', kind: 'personal', vault: vaultOf('/v/Work.conduit', [{ id: 'e-work', name: 'web-01' }]) });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: vaultOf('/v/clinic.conduit', [{ id: 'e-clinic', name: 'pacs-01' }]), name: 'Clinic', teamId: 't1' });
  return {
    openVaults,
    mcpConnections: new SessionRegistry(),
    approvalQueue: new ApprovalQueue(),
    sessionDrivers: { isTakenOver: () => false },
    terminalManager: { listSessions: (): string[] => [], isAgentTerminal: () => false, isConnected: () => true },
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

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
  token = agentSessionTokens.issue();
  book = toolCallPasses.register(token, () => CHAT);
  chatReaches.begin(CHAT.id, { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }] });
  chatApprovals.begin(CHAT.id, 'full_auto', () => {});
});

afterEach(() => {
  state.approvalQueue.denyAll(null);
  book.release();
  agentSessionTokens.revoke(token);
  chatReaches.end(CHAT.id);
  chatApprovals.end(CHAT.id);
  chatVaultActs.end(CHAT.id);
});

describe('the vaults a chat acts in', () => {
  it('are noted as its requests reach them, each once', async () => {
    await call('EntryGetInfo', { id: 'e-work', vault: 'Work' });
    await call('EntryGetInfo', { id: 'e-clinic', vault: 'Clinic' });
    await call('EntryGetInfo', { id: 'e-work', vault: 'Work' });
    expect(chatVaultActs.of(CHAT.id)).toEqual([
      { kind: 'personal', vaultId: 'lin-work' },
      { kind: 'team', vaultId: 'tv-clinic' },
    ]);
  });

  it('are not noted for a list across every vault, or a request outside the chat\'s reach', async () => {
    await call('EntryList', {});
    chatReaches.set(CHAT.id, { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] });
    await call('EntryGetInfo', { id: 'e-clinic', vault: 'Clinic' });
    expect(chatVaultActs.of(CHAT.id)).toEqual([]);
  });

  it('are not noted for a request of no chat', async () => {
    const outside = agentSessionTokens.issue();
    try {
      await call('EntryGetInfo', { id: 'e-work', vault: 'Work' }, outside);
    } finally {
      agentSessionTokens.revoke(outside);
    }
    expect(chatVaultActs.of(CHAT.id)).toEqual([]);
  });
});
