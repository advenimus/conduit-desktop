// @vitest-environment node
// Every tool call of a Claude chat asks the user in the approval queue before it runs. Once opens a
// pass for that one call in the main process; Deny goes back to the agent with the user's note.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval, type ChatToolApprovalDeps, type DescribedCall } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import type { ChatEvent } from '../chat-events.js';

const CHAT = { id: 'chat-1', name: 'Patch the web servers' };
const VAULT = { id: 'vault-a', name: 'Northwind IT' };
const RUN_DF: DescribedCall = {
  kind: 'ask',
  toolClass: 'act',
  vault: VAULT,
  targetId: 'session-1',
  detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'df -h' },
};
const SUGGESTIONS = [{ type: 'addRules', rules: [{ toolName: 'mcp__conduit__terminal_execute' }], behavior: 'allow', destination: 'localSettings' }];
const DAY_MS = 24 * 60 * 60 * 1000;

function setUp(over: Partial<ChatToolApprovalDeps> = {}) {
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const described: Array<[string, unknown]> = [];
  const approval = new ChatToolApproval({
    chat: () => CHAT,
    agentName: 'Claude',
    describe: (tool, input) => {
      described.push([tool, input]);
      return RUN_DF;
    },
    asksItself: () => false,
    queue,
    passes: passes.register('token-1', () => CHAT),
    ...over,
  });
  const ask = (
    toolName = 'mcp__conduit__terminal_execute',
    input: Record<string, unknown> = { connection_id: 'session-1', command: 'df -h' },
    signal = new AbortController().signal,
    mcpServer: { name: string; source: string } | undefined = { name: 'conduit', source: 'dynamic' },
  ) => approval.canUseTool(toolName, input, { signal, suggestions: SUGGESTIONS as never, toolUseID: 'toolu_1', requestId: 'req-1', mcpServer }) as Promise<PermissionResult>;
  const covered = () => passes.covers('token-1', { tool: 'terminal_execute', toolClass: 'act', vaultId: 'vault-a', targetId: 'session-1' });
  return { queue, passes, approval, ask, covered, described };
}

async function stateOf<T>(promise: Promise<T>): Promise<T | 'waiting'> {
  return Promise.race([promise, Promise.resolve('waiting' as const)]);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a tool call in a Claude chat', () => {
  it('asks the user, naming the chat, the agent, the tool, the vault and the asset', async () => {
    const { queue, ask, described } = setUp();
    void ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(described).toEqual([['terminal_execute', { connection_id: 'session-1', command: 'df -h' }]]);
    expect(queue.listPending()).toEqual([
      expect.objectContaining({ kind: 'normal', choices: ['once', 'deny'], chat: CHAT, agent_name: 'Claude', vault: VAULT, detail: RUN_DF.kind === 'ask' && RUN_DF.detail }),
    ]);
  });

  it('runs once on Once: the call is allowed and a pass covers it in the main process', async () => {
    const { queue, ask, covered } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(covered()).toBe(false);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await answer).toEqual({ behavior: 'allow', updatedInput: { connection_id: 'session-1', command: 'df -h' } });
    expect(covered()).toBe(true);
  });

  it('never returns the offered "always allow" rule', async () => {
    const { queue, ask } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    const result = await answer;
    expect(result).not.toHaveProperty('updatedPermissions');
    expect(JSON.stringify(result)).not.toContain('localSettings');
  });

  it('gives a denied call back to the agent with the note, and opens no pass', async () => {
    const { queue, ask, covered } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: 'restart after 6 pm' });
    const result = await answer;
    expect(result.behavior).toBe('deny');
    expect((result as { message: string }).message).toBe(
      'The user did not allow this action (terminal_execute). Their note: restart after 6 pm. Do not try it another way; ask the user what to do.',
    );
    expect(result).not.toHaveProperty('interrupt');
    expect(covered()).toBe(false);
  });

  it('waits for the answer however long it takes', async () => {
    const { queue, ask } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);
    expect(await stateOf(answer)).toBe('waiting');
    expect(queue.listPending()).toHaveLength(1);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect((await answer).behavior).toBe('allow');
  });

  it('asks Once or Deny for an always-ask action', async () => {
    const { queue, ask } = setUp({ describe: () => ({ ...RUN_DF, toolClass: 'always-ask' } as DescribedCall) });
    void ask('mcp__conduit__credential_delete', { credential_id: 'c-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.listPending().map((q) => [q.kind, q.choices])).toEqual([['always_ask', ['once', 'deny']]]);
  });

  it('refuses without asking when the vault cannot be chosen, with the reason', async () => {
    const { queue, ask } = setUp({ describe: () => ({ kind: 'refused', message: 'Several vaults are open, so say which one with vault.' }) });
    expect(await ask()).toEqual({ behavior: 'deny', message: 'Several vaults are open, so say which one with vault.' });
    expect(queue.listPending()).toEqual([]);
  });

  it('refuses without asking when no vault is open', async () => {
    const { queue, ask } = setUp({ describe: () => ({ ...RUN_DF, vault: null } as DescribedCall) });
    const result = await ask();
    expect(result.behavior).toBe('deny');
    expect((result as { message: string }).message).toMatch(/No vault is open/);
    expect(queue.listPending()).toEqual([]);
  });

  it("refuses a tool that is not Conduit's, without asking", async () => {
    const { queue, ask } = setUp();
    const refused = { behavior: 'deny', message: "Only Conduit's tools can be used in this chat." };
    expect(await ask('Bash', { command: 'rm -rf /' })).toEqual(refused);
    expect(await ask('mcp__other__terminal_execute')).toEqual(refused);
    expect(await ask('mcp__conduit__')).toEqual(refused);
    expect(await ask(undefined, undefined, undefined, { name: 'conduit_other', source: 'dynamic' })).toEqual(refused);
    expect(queue.listPending()).toEqual([]);
  });

  it('asks even before a call that only looks', async () => {
    const { queue, ask } = setUp({ describe: () => ({ ...RUN_DF, toolClass: 'look' } as DescribedCall) });
    void ask('mcp__conduit__entry_list', {});
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.listPending().map((q) => q.kind)).toEqual(['normal']);
  });

  it('leaves a call whose handler asks the user itself to that question, without asking twice', async () => {
    const { queue, ask } = setUp({ asksItself: (tool, input) => tool === 'credential_read' && input.reveal === true });
    const result = await ask('mcp__conduit__credential_read', { credential_id: 'c-1', reveal: true, purpose: 'type it' });
    expect(result).toEqual({ behavior: 'allow', updatedInput: { credential_id: 'c-1', reveal: true, purpose: 'type it' } });
    expect(queue.listPending()).toEqual([]);
  });
});

describe('when the chat or its Claude process ends while a question waits', () => {
  it('takes the question down and runs nothing', async () => {
    const { queue, ask, approval, covered } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    const [{ request_id }] = queue.listPending();
    approval.end('chat_closed');
    expect(queue.listPending()).toEqual([]);
    expect((await answer).behavior).toBe('deny');
    expect(queue.answer(request_id, { choice: 'once' })).toBe('not_waiting');
    expect(covered()).toBe(false);
  });

  it('runs nothing when the chat ends right after the answer', async () => {
    const { queue, ask, approval, covered } = setUp();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    approval.end('chat_closed');
    expect(await answer).toEqual({ behavior: 'deny', message: 'This chat has ended.' });
    expect(covered()).toBe(false);
  });

  it('takes it down when Claude stops waiting for it', async () => {
    const { queue, ask } = setUp();
    const stop = new AbortController();
    const answer = ask(undefined, undefined, stop.signal);
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    expect(queue.listPending()).toEqual([]);
    expect((await answer).behavior).toBe('deny');
  });

  it("denies the chat's other waiting questions and asks nothing more", async () => {
    const { queue, ask, approval, described } = setUp();
    const other = queue.ask({ kind: 'always_ask', vault: VAULT, agent_name: 'Claude', detail: RUN_DF.kind === 'ask' ? RUN_DF.detail : (null as never), chat: CHAT });
    approval.end('chat_closed');
    expect(await other).toEqual({ choice: 'deny', note: 'This chat has ended.' });
    expect(await ask()).toEqual({ behavior: 'deny', message: 'This chat has ended.' });
    expect(described).toEqual([]);
    expect(queue.listPending()).toEqual([]);
  });
});

describe('what the chat records of its questions', () => {
  function recording(over: Partial<ChatToolApprovalDeps> = {}) {
    const events: ChatEvent[] = [];
    return { events, ...setUp({ emit: (e) => events.push(e), ...over }) };
  }
  const ASKED = {
    type: 'question',
    id: 'toolu_1',
    tool: 'terminal_execute',
    input: { connection_id: 'session-1', command: 'df -h' },
    kind: 'normal',
    vault: VAULT,
    detail: RUN_DF.kind === 'ask' ? RUN_DF.detail : null,
  };

  it('records the question with what a restart needs to ask it again, then Once', async () => {
    const { events, queue, ask } = recording();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual([ASKED]);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    await answer;
    expect(events).toEqual([ASKED, { type: 'question_answered', id: 'toolu_1', choice: 'once', note: null }]);
  });

  it('records Deny with its note', async () => {
    const { events, queue, ask } = recording();
    const answer = ask();
    await vi.advanceTimersByTimeAsync(0);
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: 'not on prod' });
    await answer;
    expect(events.at(-1)).toEqual({ type: 'question_answered', id: 'toolu_1', choice: 'deny', note: 'not on prod' });
  });

  it('records a question taken down when the chat closes, when its Claude process ends, or when Claude stops waiting', async () => {
    for (const [reason, stopIt] of [
      ['chat_closed', (a: ChatToolApproval) => a.end('chat_closed')],
      ['process_ended', (a: ChatToolApproval) => a.end('process_ended')],
    ] as const) {
      const { events, approval, ask } = recording();
      const answer = ask();
      await vi.advanceTimersByTimeAsync(0);
      stopIt(approval);
      await answer;
      expect([reason, events.at(-1)]).toEqual([reason, { type: 'question_taken_down', id: 'toolu_1', reason }]);
    }
    const { events, ask } = recording();
    const stop = new AbortController();
    const answer = ask(undefined, undefined, stop.signal);
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    await answer;
    expect(events.at(-1)).toEqual({ type: 'question_taken_down', id: 'toolu_1', reason: 'agent_stopped' });
  });

  it('records nothing for a call refused without a question', async () => {
    const { events, ask } = recording({ describe: () => ({ kind: 'refused', message: 'no' }) });
    await ask();
    await ask('Bash');
    expect(events).toEqual([]);
  });
});

describe('how long a pass lasts', () => {
  async function allowed() {
    const set = setUp();
    const answer = set.ask();
    await vi.advanceTimersByTimeAsync(0);
    set.queue.answer(set.queue.listPending()[0].request_id, { choice: 'once' });
    await answer;
    return set;
  }

  it('ends with the result of its call', async () => {
    const { approval, covered } = await allowed();
    approval.toolResult('toolu_other');
    expect(covered()).toBe(true);
    approval.toolResult('toolu_1');
    expect(covered()).toBe(false);
  });

  it('ends with the turn', async () => {
    const { approval, covered } = await allowed();
    approval.turnEnded();
    expect(covered()).toBe(false);
  });

  it('ends with the chat', async () => {
    const { approval, covered } = await allowed();
    approval.end('chat_closed');
    expect(covered()).toBe(false);
  });
});
