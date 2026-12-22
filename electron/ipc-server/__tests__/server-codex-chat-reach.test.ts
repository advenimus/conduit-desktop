// @vitest-environment node
// On the socket: a Codex chat's requests carry its session token, which the chat registered as its own
// when it opened, so its vault reach, approval mode and questions hold in the main process exactly as a
// Claude chat's do, and the sessions it opens are its own. A vault outside the reach is refused before
// any rule or question.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false, getDataDir: () => '/tmp', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: false, external_agent_mode: 'full_auto', full_auto_allowed: true }) }));

const { handleRequest } = await import('../server.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { agentSessionTokens, AGENT_TOKEN_ENV } = await import('../../services/agent-session-tokens.js');
const { chatReaches } = await import('../../services/chats/chat-reach.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { CodexChats } = await import('../../services/ai/codex/codex-chats.js');
const { codexToolApproval } = await import('../../services/ai/codex/app-codex-chats.js');
const { findInstall } = await import('../../services/ai/providers/provider-check.js');

const { createCodexStandIn } = (await import('../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[] }): { executable: string; close(): void };
};

const AGENT = { id: 'codex-chat-agent', pid: 102, client: 'codex-mcp-client' };
const CHAT = { id: 'codex-reach-1', name: 'Check the clinic' };
const ONLY_WORK = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } as const;

function vaultOf(file: string, entries: { id: string; name: string }[]) {
  const full = entries.map((e) => ({ ...e, entry_type: 'ssh', host: `${e.name}.lan`, port: 22, created_at: '', updated_at: '' }));
  return {
    isUnlocked: () => true,
    getFilePath: () => file,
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
    terminalManager: { listSessions: (): string[] => [], isAgentTerminal: () => false, isConnected: () => true, createLocalShell: () => 'shell-1', startReading: () => undefined },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];
const cleanups: Array<() => unknown> = [];
let state: ReturnType<typeof fakeState>;
let token: string;

const call = (type: string, payload: Record<string, unknown>) => handleRequest({ type, payload, agent: AGENT, token }, state as unknown as State);
const codeOf = (response: { payload: unknown }) => (response.payload as { code?: string }).code;
const idsOf = (response: { payload: unknown }) => (response.payload as { entries?: { id: string }[] }).entries?.map((e) => e.id) ?? response.payload;

beforeEach(async () => {
  resetSessionClaimsForTest();
  state = fakeState();
  const standIn = createCodexStandIn({ tapes: ['codex-chat-modes'] });
  cleanups.push(() => standIn.close());
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-codex-reach-')));
  cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { PATH: path.dirname(standIn.executable), HOME: home };
  const chats = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(home, 'codex-chat'),
    conduitServer: (tokenEnv) => {
      token = tokenEnv[AGENT_TOKEN_ENV];
      return { command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } };
    },
    tokens: agentSessionTokens,
    toolApproval: codexToolApproval(() => ({ describe: () => ({ kind: 'refused', message: 'not in this test' }), asksItself: () => false, queue: state.approvalQueue })),
  });
  cleanups.push(() => chats.dispose());
  chatReaches.begin(CHAT.id, ONLY_WORK);
  cleanups.push(() => chatReaches.end(CHAT.id));
  const chat = await chats.start({ model: null, onEvent: () => {}, chat: () => CHAT });
  cleanups.push(() => chat.close());
});

afterEach(async () => {
  state.approvalQueue.denyAll(null);
  for (const c of cleanups.splice(0).reverse()) await c();
});

describe("a Codex chat limited to one vault, on the socket", () => {
  it('is refused the other vault before anything is asked, in Ask and in Full auto, and reads its own', async () => {
    for (const mode of ['ask', 'full_auto'] as const) {
      chatApprovals.begin(CHAT.id, mode, () => {});
      try {
        expect(codeOf(await call('EntryGetInfo', { id: 'e-clinic', vault: 'Clinic' })), mode).toBe('VAULT_OUT_OF_REACH');
        expect(codeOf(await call('EntryList', { vault: 'Clinic' })), mode).toBe('VAULT_OUT_OF_REACH');
        expect(state.approvalQueue.listPending(), mode).toEqual([]);
      } finally {
        chatApprovals.end(CHAT.id);
      }
    }
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    try {
      expect(idsOf(await call('EntryList', {}))).toEqual(['e-work']);
    } finally {
      chatApprovals.end(CHAT.id);
    }
  });

  it('asks in the chat, as its mode says, for its own vault, with external agents turned off', async () => {
    chatApprovals.begin(CHAT.id, 'ask', () => {});
    try {
      const pending = call('EntryList', { vault: 'Work' });
      await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
      const [question] = state.approvalQueue.listPending();
      expect([question.chat, question.mode]).toEqual([CHAT, 'ask']);
      state.approvalQueue.answer(question.request_id, { choice: 'once' });
      expect(idsOf(await pending)).toEqual(['e-work']);
    } finally {
      chatApprovals.end(CHAT.id);
    }
  });

  it('owns the sessions it opens, as a Claude chat does', async () => {
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    try {
      const opened = await call('LocalShellCreate', { shell_type: null });
      const sessionId = (opened.payload as { session_id: string }).session_id;
      expect(state.mcpConnections.get(sessionId)?.origin.openedBy).toEqual({ kind: 'chat', chat: CHAT, agent: AGENT });
    } finally {
      chatApprovals.end(CHAT.id);
    }
  });
});
