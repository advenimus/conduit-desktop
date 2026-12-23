// @vitest-environment node
// How a Codex chat puts Codex's tool approvals to the chat's approval: which call a question is about,
// what it answers, and when a waiting question goes away.
import { describe, expect, it } from 'vitest';
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { CodexToolApproval, type ChatApprover } from '../codex-tool-approval.js';

interface Asked {
  tool: string;
  input: Record<string, unknown>;
  id: string;
  signal: AbortSignal;
  rowless: boolean;
  settle: (r: PermissionResult) => void;
}

function fakeApprover() {
  const asked: Asked[] = [];
  const log: string[] = [];
  const approver: ChatApprover = {
    canUseTool: (tool, input, options) =>
      new Promise((settle) => {
        asked.push({ tool, input, id: options.toolUseID, signal: options.signal, rowless: options.rowless === true, settle });
      }),
    toolResult: (id) => log.push(`result ${id}`),
    turnEnded: () => log.push('turn ended'),
    end: (reason) => log.push(`end ${reason} ${asked.map((a) => a.signal.aborted).join(',')}`),
  };
  return { approver, asked, log };
}

const ALLOW: PermissionResult = { behavior: 'allow', updatedInput: {} };
const DENY: PermissionResult = { behavior: 'deny', message: 'no' };

const approvalRequest = (tool: string, params: Record<string, unknown> | undefined, server = 'conduit_app') => ({
  threadId: 't1',
  turnId: 'turn-1',
  serverName: server,
  mode: 'form',
  _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: tool, tool_params: params },
});

const started = (id: string, tool: string, args: unknown, server = 'conduit_app') => ({ item: { type: 'mcpToolCall', id, server, tool, arguments: args } });

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

describe('a Codex tool approval in a chat', () => {
  it('asks the chat about the Conduit tool, under the id of the call Codex started, and accepts when allowed', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/started', started('call-9', 'entry_update_notes', { entry_id: 'e1', notes: 'x' }));
    const answer = approval.answer(approvalRequest('entry_update_notes', { notes: 'x', entry_id: 'e1' }), 4);
    await flush();
    expect(asked.map(({ tool, input, id }) => ({ tool, input, id }))).toEqual([
      { tool: 'mcp__conduit__entry_update_notes', input: { notes: 'x', entry_id: 'e1' }, id: 'call-9' },
    ]);
    asked[0].settle(ALLOW);
    expect(await answer).toEqual({ reply: { result: { action: 'accept', content: null, _meta: null } }, notice: null });
  });

  it('declines when the chat says no', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    const answer = approval.answer(approvalRequest('credential_delete', { credential_id: 'c1' }), 0);
    await flush();
    asked[0].settle(DENY);
    expect(await answer).toEqual({ reply: { result: { action: 'decline', content: null, _meta: null } }, notice: null });
  });

  it('declines when the chat gives no answer at all', async () => {
    const approver: ChatApprover = { ...fakeApprover().approver, canUseTool: async () => null };
    expect((await new CodexToolApproval(approver, 'conduit_app').answer(approvalRequest('entry_info', {}), 0)).reply).toEqual({ result: { action: 'decline', content: null, _meta: null } });
  });

  it('follows only the start and end of Conduit tool call items', async () => {
    const { approver, asked, log } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/mcpToolCall/progress', started('call-1', 'entry_info', { entry_id: 'e1' }));
    approval.notification('item/started', {});
    approval.notification('item/completed', { item: null });
    expect(log).toEqual([]);
    approval.notification('item/started', started('call-2', 'entry_info', { entry_id: 'e1' }));
    approval.notification('item/completed', started('call-2', 'entry_info', { entry_id: 'e1' }));
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 3);
    await flush();
    expect(asked.map((a) => a.id)).toEqual(['codex-request-3']);
  });

  it('declines a request that is not about Conduit\'s server in this chat, asking nothing', async () => {
    const { approver, asked } = fakeApprover();
    const answer = await new CodexToolApproval(approver, 'conduit_app').answer(approvalRequest('entry_info', {}, 'tmux'), 0);
    expect(answer).toEqual({ reply: { result: { action: 'decline', content: null, _meta: null } }, notice: 'Codex asked to use a tool Conduit does not know, so it said no.' });
    expect(asked).toEqual([]);
  });

  it('names a question by Codex\'s request when no started call matches it', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/started', started('call-1', 'entry_info', { entry_id: 'e1' }));
    approval.notification('item/started', { item: { type: 'reasoning', id: 'r1' } });
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e2' }), 7);
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 8);
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 9);
    await flush();
    expect(asked.map((a) => a.id)).toEqual(['codex-request-7', 'call-1', 'codex-request-9']);
    expect(asked.map((a) => a.rowless)).toEqual([true, false, true]);
  });

  it('takes a call with no arguments as one with empty input', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/started', started('call-1', 'connection_list', undefined));
    void approval.answer(approvalRequest('connection_list', undefined), 1);
    await flush();
    expect(asked.map((a) => [a.id, a.input])).toEqual([['call-1', {}]]);
  });

  it('ends the call\'s pass with its result, and a later call with the same input is its own', async () => {
    const { approver, asked, log } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/started', started('call-1', 'entry_info', { entry_id: 'e1' }));
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 1);
    await flush();
    approval.notification('item/completed', started('call-1', 'entry_info', { entry_id: 'e1' }));
    approval.notification('item/completed', { item: { type: 'agentMessage', id: 'm1' } });
    expect(log).toEqual(['result call-1']);
    approval.notification('item/started', started('call-2', 'entry_info', { entry_id: 'e1' }));
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 2);
    await flush();
    expect(asked.map((a) => a.id)).toEqual(['call-1', 'call-2']);
  });

  it('takes a waiting question down when Codex stops waiting for that request, only that one', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 1);
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e2' }), 2);
    await flush();
    approval.notification('serverRequest/resolved', { threadId: 't1', requestId: 2 });
    expect(asked.map((a) => a.signal.aborted)).toEqual([false, true]);
  });

  it('forgets a question once answered, so Codex resolving it later changes nothing', async () => {
    const { approver, asked } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    const answer = approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 1);
    await flush();
    asked[0].settle(ALLOW);
    await answer;
    approval.notification('serverRequest/resolved', { threadId: 't1', requestId: 1 });
    expect(asked[0].signal.aborted).toBe(false);
  });

  it('at the end of a turn takes waiting questions down, ends the turn\'s passes and forgets its calls', async () => {
    const { approver, asked, log } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    approval.notification('item/started', started('call-1', 'entry_info', { entry_id: 'e1' }));
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 1);
    await flush();
    approval.notification('turn/completed', { threadId: 't1', turn: { id: 'turn-1' } });
    expect(asked[0].signal.aborted).toBe(true);
    expect(log).toEqual(['turn ended']);
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 2);
    await flush();
    expect(asked[1].id).toBe('codex-request-2');
  });

  it('when the chat ends, ends the chat approval first, then takes the waiting questions down', async () => {
    const { approver, asked, log } = fakeApprover();
    const approval = new CodexToolApproval(approver, 'conduit_app');
    void approval.answer(approvalRequest('entry_info', { entry_id: 'e1' }), 1);
    await flush();
    approval.end('process_ended');
    expect(log).toEqual(['end process_ended false']);
    expect(asked[0].signal.aborted).toBe(true);
  });
});
