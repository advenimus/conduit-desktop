// @vitest-environment node
// A Codex chat's memory tool calls go through the same approval as every other tool: Codex asks before
// each call, the one tool class map says Look, and the chat's mode decides, so they ask in Ask and run
// by themselves in Ask for changes and Full auto. Run on the Codex stand-in with the memory recording,
// and the question built by the app's own reader of a tool call over a real open vault.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { AgentSessionTokens } = await import('../../../agent-session-tokens.js');
const { ApprovalQueue } = await import('../../../approval-queue.js');
const { findInstall } = await import('../../providers/provider-check.js');
const { ChatApprovals } = await import('../../../chats/chat-approvals.js');
const { ChatToolApproval } = await import('../../../chats/chat-tool-approval.js');
const { ToolCallPasses } = await import('../../../chats/tool-call-passes.js');
const { describeToolCall } = await import('../../../../ipc-server/tool-call-question.js');
const { OpenVaultRegistry } = await import('../../../open-vaults.js');
const { SessionRegistry } = await import('../../../session-record.js');
const { ConduitVault } = await import('../../../vault/vault.js');
const { CodexChats } = await import('../codex-chats.js');
import type { Answer, Question } from '../../../approval-queue.js';
import type { ChatEvent } from '../../../chats/chat-events.js';
import { replyEnded } from './codex-reply.js';

interface CodexStandIn {
  executable: string;
  state(): { diverged: string | null; log: Array<Record<string, any>> };
  close(): void;
}
const { createCodexStandIn } = (await import('../../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[] }): CodexStandIn;
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const CHAT = { id: 'chat-1', name: 'Remember things' };

function setUp() {
  const s = createCodexStandIn({ tapes: ['codex-memory'] });
  cleanups.push(() => s.close());
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const vault = new ConduitVault(path.join(tempDir('cv-codex-vault-'), 'Personal.conduit'));
  vault.initializeWithKey(crypto.randomBytes(32));
  const openVaults = new OpenVaultRegistry<InstanceType<typeof ConduitVault>>();
  openVaults.open({ id: 'lin-personal', kind: 'personal', vault });
  const state = { openVaults, mcpConnections: new SessionRegistry(), sessionDrivers: { isTakenOver: () => false } };
  const queue = new ApprovalQueue();
  const rules = new ChatApprovals();
  const events: ChatEvent[] = [];
  const host = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
    toolApproval: (token, chat, emit) =>
      new ChatToolApproval({
        chat,
        agentName: 'Codex',
        describe: (tool, input) => describeToolCall(tool, input, state as unknown as Parameters<typeof describeToolCall>[2], null),
        asksItself: () => false,
        queue,
        passes: new ToolCallPasses().register(token, chat),
        rules,
        emit,
      }),
  });
  cleanups.push(() => host.dispose());
  rules.begin(CHAT.id, 'ask', () => {});
  const start = () => host.start({ model: null, onEvent: (e) => events.push(e), chat: () => CHAT });
  return { s, queue, rules, events, start };
}

/** Sends a message; when `answer` is given, waits for its question and answers it. Returns the question. */
async function turn(chat: { send(text: string): Promise<void>; readonly running: boolean }, queue: InstanceType<typeof ApprovalQueue>, text: string, answer?: Answer): Promise<Question | null> {
  const sent = chat.send(text);
  let asked: Question | null = null;
  if (answer) {
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1), { timeout: 5_000 });
    asked = queue.listPending()[0];
    queue.answer(asked.request_id, answer);
  }
  await sent;
  await replyEnded(() => chat.running);
  expect(queue.listPending()).toEqual([]);
  return asked;
}

const ACCEPT = { action: 'accept', content: null, _meta: null };

describe("a Codex chat's memory tools", () => {
  it('ask in Ask, as Look calls, and run by themselves in Ask for changes and Full auto', async () => {
    const { s, queue, rules, events, start } = setUp();
    const chat = await start();

    const save = await turn(chat, queue, 'Remember that I like short answers.', { choice: 'once' });
    expect(save?.detail).toMatchObject({ tool: 'memory_save', tool_class: 'look' });
    expect([save?.kind, save?.mode, save?.agent_name, save?.chat]).toEqual(['normal', 'ask', 'Codex', CHAT]);
    const forget = await turn(chat, queue, 'Forget that I like short answers.', { choice: 'once' });
    expect(forget?.detail).toMatchObject({ tool: 'memory_forget', tool_class: 'look' });

    rules.setMode(CHAT.id, 'ask_for_changes');
    await turn(chat, queue, 'What do you remember about short answers?');
    await turn(chat, queue, 'Remember that I use tabs.');

    rules.setMode(CHAT.id, 'full_auto');
    await turn(chat, queue, 'Forget that I use tabs.');

    expect(s.state().log.filter((e) => e.kind === 'client' && e.method === null).map((e) => e.result)).toEqual([ACCEPT, ACCEPT, ACCEPT, ACCEPT, ACCEPT]);
    expect(events.filter((e) => e.type === 'tool_call').map((e) => (e as { name: string }).name)).toEqual(['memory_save', 'memory_forget', 'memory_list', 'memory_save', 'memory_forget']);
    expect(events.filter((e) => e.type === 'question')).toHaveLength(2);
    expect(s.state().diverged).toBeNull();
  });

  it("are set to ask on thread/start, with Codex's own memory off", async () => {
    const { s, start } = setUp();
    await start();
    const config = s.state().log.find((e) => e.kind === 'client' && e.method === 'thread/start')!.params.config;
    const [server] = Object.keys(config).filter((k) => /^mcp_servers\.[^.]+$/.test(k));
    for (const tool of ['memory_save', 'memory_forget', 'memory_list', 'memory_tidy']) expect(config[server].tools[tool]).toEqual({ approval_mode: 'prompt' });
    expect(config['features.memories']).toBe(false);
  });
});
