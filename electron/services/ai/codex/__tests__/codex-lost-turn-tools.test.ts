// @vitest-environment node
// On the socket: a tool call of a turn Codex did not stop is refused from the moment its chat goes on
// without it, whatever the chat's mode, and also once the chat carries on under a new agent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { FakeAppServer } from './fake-app-server.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = () => new FakeAppServer();
  return { ...actual, default: { ...actual, spawn }, spawn };
});
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../../env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false, getDataDir: () => '/tmp', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }) }));

const { handleRequest } = await import('../../../../ipc-server/server.js');
const { OpenVaultRegistry } = await import('../../../open-vaults.js');
const { SessionRegistry } = await import('../../../session-record.js');
const { agentSessionTokens, AGENT_TOKEN_ENV } = await import('../../../agent-session-tokens.js');
const { chatReaches } = await import('../../../chats/chat-reach.js');
const { ALL_OPEN_VAULTS } = await import('../../../chats/vault-reach.js');
const { chatApprovals } = await import('../../../chats/chat-approvals.js');
const { ApprovalQueue } = await import('../../../approval-queue.js');
const { CodexChats } = await import('../codex-chats.js');
const { codexToolApproval } = await import('../app-codex-chats.js');

const CHAT = { id: 'codex-lost-1', name: 'Check the clinic' };
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const c of cleanups.splice(0).reverse()) await c();
});

it('is refused, as is a question it still waits on, while the chat goes on', async () => {
  chatApprovals.followFullAutoSetting(() => true);
  const openVaults = new OpenVaultRegistry<object>();
  const vault = { isUnlocked: () => true, getFilePath: () => '/v/Work.conduit', listEntries: () => [], getEntryMeta: () => null, getEntry: () => null };
  openVaults.open({ id: 'lin-work', kind: 'personal', vault } as never);
  const approvalQueue = new ApprovalQueue();
  const state = {
    openVaults,
    approvalQueue,
    mcpConnections: new SessionRegistry(),
    sessionDrivers: { isTakenOver: () => false },
    chatHost: { isMemoryOff: () => false },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-codex-lost-tools-'));
  cleanups.push(() => fs.rmSync(folder, { recursive: true, force: true }));
  const agents: string[] = [];
  const chats = new CodexChats({
    install: async () => ({ path: 'codex', env: {}, chatStart: { allowed: true } }),
    chatFolder: path.join(folder, 'codex-chat'),
    conduitServer: (toolEnv) => {
      agents.push(toolEnv[AGENT_TOKEN_ENV]);
      return { command: 'node', args: [], env: { ...toolEnv } };
    },
    tokens: agentSessionTokens,
    toolApproval: codexToolApproval(() => ({ describe: () => ({ kind: 'refused', message: 'not in this test' }), asksItself: () => false, queue: approvalQueue })),
  });
  cleanups.push(() => chats.dispose());
  chatReaches.begin(CHAT.id, ALL_OPEN_VAULTS);
  cleanups.push(() => chatReaches.end(CHAT.id));
  chatApprovals.begin(CHAT.id, 'full_auto', () => {});
  cleanups.push(() => chatApprovals.end(CHAT.id));

  const listEntries = (agent: string) =>
    handleRequest({ type: 'EntryList', payload: {}, agent: { id: 'codex', pid: 1, client: 'codex-mcp-client' }, token: agent }, state as never);
  const options = { model: null, onEvent: () => {}, chat: () => CHAT };
  await chats.start({ ...options, chat: () => ({ id: 'codex-other', name: 'Another chat' }) });
  const chat = await chats.start(options);
  const [, stoppedAgent] = agents;
  await chat.send('Look at web-01');
  expect((await listEntries(stoppedAgent)).payload).toMatchObject({ entries: [] });

  chatApprovals.setMode(CHAT.id, 'ask');
  const waiting = listEntries(stoppedAgent);
  await vi.waitFor(() => expect(approvalQueue.listPending()).toHaveLength(1));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  FakeAppServer.started[0].unanswered.add('turn/interrupt');
  const stopped = chat.interrupt();
  await vi.advanceTimersByTimeAsync(4000);
  await stopped;
  expect(approvalQueue.listPending()).toEqual([]);
  expect((await waiting).payload).toMatchObject({ code: 'APPROVAL_DENIED' });

  chatApprovals.setMode(CHAT.id, 'full_auto');
  expect((await listEntries(stoppedAgent)).payload).toMatchObject({ code: 'CHAT_ENDED' });
  await chats.resume({ ...options, threadId: chat.threadId });
  expect((await listEntries(stoppedAgent)).payload).toMatchObject({ code: 'CHAT_ENDED' });
  expect((await listEntries(agents[2])).payload).toMatchObject({ entries: [] });
});
