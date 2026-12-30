// @vitest-environment node
// A Claude chat whose process dies while a question waits, with Conduit closing at the same moment:
// after the restart the chat is paused, and Continue asks the question again from Conduit's own record
// through the same approval queue. On Once the agent is told; it calls the tool again under a new id,
// and that call runs without a second question. The user's Claude Code is the provider stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forkSession, getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat, type ClaudeChatDeps, type ClaudeChatResume } from '../claude-chat.js';
import { closeAllAndWait } from './chats-ended.js';
import { ChatHost, type ProviderChatResumer } from '../chat-host.js';
import { applyChatEvents, isSavedEvent, newTranscript, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval, type DescribedCall } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import { RestartAnswers } from '../restart-answers.js';
import { askAgain } from '../restart-question.js';
import { pausedChat } from '../chat-pause.js';
import { resumePoint } from '../chat-record.js';

interface ClaudeStandIn { executable: string; configDir: string; state(): { diverged: string | null; log: Array<{ kind: string; toolName?: string; behavior?: string | null }> }; close(): void }
const { createClaudeStandIn } = (await import('../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): ClaudeStandIn;
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function folder(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-restart-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const VAULT = { id: 'vault-a', name: 'Northwind IT' };
const describeCall = (tool: string, input: Record<string, unknown>): DescribedCall => ({
  kind: 'ask',
  toolClass: 'act',
  vault: VAULT,
  targetId: null,
  assetId: null,
  detail: { type: 'tool_call', tool, tool_class: 'act', target: null, summary: String(input.text ?? '') },
});

/** One run of the app: its approval queue, its rules and the answers it carries; a restart is a new one. */
function appRun(standIn: ClaudeStandIn, workDir: string) {
  const queue = new ApprovalQueue();
  const rules = new ChatApprovals();
  const restart = new RestartAnswers();
  const passes = new ToolCallPasses();
  const tokens = new AgentSessionTokens();
  const published: ChatEventEnvelope[] = [];
  const deps = (chatId: string, resume?: ClaudeChatResume): ClaudeChatDeps => ({
    query,
    findInstall: () => findInstall('claude', { env: { PATH: path.dirname(standIn.executable), HOME: os.homedir() }, home: folder(), systemFolders: [] }),
    conduitServer: (tokenEnv) => ({ type: 'stdio', command: process.execPath, args: ['-e', ''], env: { ...tokenEnv } }),
    tokens,
    workDir,
    sessions: { fork: forkSession, messages: getSessionMessages },
    instructions: 'You are an agent inside Conduit.',
    chatId,
    toolApproval: (token, chat, record) =>
      new ChatToolApproval({ chat, agentName: 'Claude', describe: describeCall, asksItself: () => false, queue, passes: passes.register(token, chat), rules, emit: record, restart }),
    ...(resume ? { resume } : {}),
  });
  const resumer: ProviderChatResumer = async (chatId, emit, { conversationId, firstMessage = null }) => {
    const chat = new ClaudeChat(deps(chatId, { current: { sessionId: conversationId, messageIds: [] }, hidden: new Map(), firstMessage }), emit);
    await chat.open();
    return chat;
  };
  const host = new ChatHost(
    { claude: (chatId, emit) => new ClaudeChat(deps(chatId), emit) },
    (envelope) => published.push(envelope),
    () => '00000000-0000-4000-8000-0000000000c1',
    () => {},
    { claude: resumer },
    {
      now: () => Date.now(),
      closeSessions: async () => {},
      askAgain: (chat, _provider, question, emit, stopped) => askAgain({ describe: describeCall, queue, rules, restart, agentName: 'Claude' }, chat, question, emit, stopped),
    },
    rules,
  );
  const closeAll = () => closeAllAndWait(host, published);
  cleanups.push(closeAll);
  const events = () => published.map((p) => p.event).filter(isSavedEvent);
  return { host, closeAll, queue, events };
}

async function until<T>(read: () => T | undefined | null | false, what: string): Promise<T> {
  for (let i = 0; i < 1000; i++) {
    const value = read();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('a chat that was waiting on a question when Conduit closed (provider stand-ins)', () => {
  it('is paused, asks the question again on Continue, and runs the call the agent makes again without asking twice', async () => {
    const standIn = createClaudeStandIn({ tapes: ['process-dies-mid-approval'] });
    cleanups.push(() => standIn.close());
    vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
    cleanups.push(() => vi.unstubAllEnvs());
    const workDir = folder();

    const before = appRun(standIn, workDir);
    const chatId = before.host.start('claude', { approvalMode: 'ask' });
    await before.host.send(chatId, before.host.typed('Call echo with survives?'));
    const asked = await until(() => before.events().find((e) => e.type === 'question'), 'the first question');
    // Conduit closes as the question waits: its record ends with the question.
    const saved: ChatEvent[] = before.events().slice(0, before.events().indexOf(asked) + 1);
    await until(() => before.events().some((e) => e.type === 'ended'), 'the first process to end');
    await before.closeAll();

    expect(pausedChat(saved)?.questions.map((q) => q.id)).toEqual([(asked as { id: string }).id]);
    const point = resumePoint(saved);
    expect(point?.conversationId).toMatch(/^[0-9a-f-]{36}$/);

    const after = appRun(standIn, workDir);
    expect(after.queue.listPending()).toEqual([]);
    await after.host.resume(chatId, 'claude', point!, saved);
    const again = await until(() => after.queue.listPending()[0], 'the question asked again');
    expect(again).toMatchObject({ chat: { id: chatId, name: 'Call echo with survives' }, vault: VAULT, agent_name: 'Claude', detail: { tool: 'echo', summary: 'survives?' } });
    expect(after.events().some((e) => e.type === 'user_message')).toBe(false);

    after.queue.answer(again.request_id, { choice: 'once' });
    await until(() => after.events().some((e) => e.type === 'turn_ended'), 'the reply after Continue');
    expect(after.queue.listPending()).toEqual([]);

    const events = after.events();
    expect(events.filter((e) => e.type === 'question_answered')).toEqual([
      { type: 'question_answered', id: (asked as { id: string }).id, choice: 'once', note: null, by: { via: 'conduit', phone: null, verified: false } },
      { type: 'question_answered', id: expect.not.stringMatching((asked as { id: string }).id), choice: 'once', note: null },
    ]);
    expect(events).toContainEqual({ type: 'tool_result', id: expect.any(String), output: 'echo: survives?', isError: false });
    const shown = applyChatEvents(newTranscript('claude'), events).messages.find((m) => m.role === 'user');
    expect(shown).toMatchObject({ role: 'user', text: 'Continue', context: 'Conduit told the agent it restarted' });
    const answers = standIn.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
    expect(answers).toEqual([null, 'allow']);
    expect(standIn.state().diverged).toBeNull();
    await after.closeAll();
  });
});
