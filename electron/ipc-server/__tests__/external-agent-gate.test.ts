// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { gateExternalAgentCall, type ExternalAgentGateDeps } from '../external-agent-gate.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import type { ApprovalMode } from '../../services/ai/approval-mode.js';
import type { ToolClass } from '../../services/ai/tool-classes.js';
import { collectApprovals } from '../../services/action-log/action-context.js';

const VAULT = { id: '/vaults/work.conduit', name: 'work' };
const OK = { type: 'Success' as const, payload: { ran: true } };
const LOCKED = { type: 'Error' as const, payload: { code: 'VAULT_LOCKED', message: 'locked' } };

function depsOf(queue: ApprovalQueue): ExternalAgentGateDeps {
  return {
    mode: () => 'ask_for_changes',
    openVault: () => VAULT,
    lockedResponse: () => LOCKED,
    classOf: () => 'act',
    riskyText: () => null,
    inputs: () => 0,
    describe: (_r, toolClass) => ({ type: 'tool_call', tool: 'terminal_execute', tool_class: toolClass, target: null, summary: null }),
    asksItself: () => false,
    queue,
  };
}

function setup(opts: { mode?: ApprovalMode; toolClass?: ToolClass; vault?: typeof VAULT | null } = {}) {
  const queue = new ApprovalQueue();
  const deps: ExternalAgentGateDeps = {
    mode: () => opts.mode ?? 'ask_for_changes',
    openVault: () => (opts.vault === undefined ? VAULT : opts.vault),
    lockedResponse: () => LOCKED,
    classOf: () => opts.toolClass ?? 'act',
    riskyText: () => null,
    inputs: () => 0,
    describe: (_r, toolClass) => ({ type: 'tool_call', tool: 'terminal_execute', tool_class: toolClass, target: 'web-01', summary: 'ls' }),
    asksItself: () => false,
    queue,
  };
  const next = vi.fn(async () => OK);
  const run = (caller: 'outside' | 'conduit' = 'outside', connection = {}) =>
    gateExternalAgentCall({ type: 'TerminalExecute', payload: {} }, { caller, agentName: 'Claude Code', connection }, deps, next);
  return { queue, next, run };
}

describe('the external agent approval gate', () => {
  it('runs a Look call in Ask for changes without asking', async () => {
    const { queue, next, run } = setup({ toolClass: 'look' });
    expect(await run()).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
    expect(queue.listPending()).toEqual([]);
  });

  it('asks before an Act call, naming the agent and the vault, with Once or Deny only', async () => {
    const { queue, next, run } = setup({ toolClass: 'act' });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    const [question] = queue.listPending();
    expect(question).toMatchObject({
      kind: 'normal',
      choices: ['once', 'deny'],
      vault: VAULT,
      agent_name: 'Claude Code',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'ls' },
    });
    expect(next).not.toHaveBeenCalled();

    queue.answer(question.request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('gives the agent a clear error with the user\'s note on Deny, and runs nothing', async () => {
    const { queue, next, run } = setup({ toolClass: 'act' });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: 'use the staging server' });
    expect(await result).toEqual({
      type: 'Error',
      payload: {
        code: 'APPROVAL_DENIED',
        message: 'The user did not allow this action (terminal_execute). Their note: use the staging server. ' +
          'Do not try it another way; ask the user what to do.',
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('leaves agents Conduit started to their own approvals, whatever the mode or vault', async () => {
    const { queue, next, run } = setup({ mode: 'ask', toolClass: 'always-ask', vault: null });
    expect(await run('conduit')).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
    expect(queue.listPending()).toEqual([]);
  });

  it('refuses every call while no vault is open, in every mode, asking nothing', async () => {
    for (const mode of ['ask', 'ask_for_changes', 'full_auto'] as const) {
      for (const toolClass of ['look', 'act', 'always-ask'] as const) {
        const { queue, next, run } = setup({ mode, toolClass, vault: null });
        expect([mode, toolClass, await run()]).toEqual([mode, toolClass, LOCKED]);
        expect(next).not.toHaveBeenCalled();
        expect(queue.listPending()).toEqual([]);
      }
    }
  });

  it('asks about an always-ask action even in Full auto, as an always-ask question', async () => {
    const { queue, next, run } = setup({ mode: 'full_auto', toolClass: 'always-ask' });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0]).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'] });
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('runs Act calls in Full auto and asks for Look calls in Ask', async () => {
    const auto = setup({ mode: 'full_auto', toolClass: 'act' });
    expect(await auto.run()).toEqual(OK);
    const ask = setup({ mode: 'ask', toolClass: 'look' });
    void ask.run();
    await vi.waitFor(() => expect(ask.queue.listPending()).toHaveLength(1));
    expect(ask.next).not.toHaveBeenCalled();
  });

  it('tells the connection the call waits for the user only when it asks', async () => {
    const waiting = vi.fn();
    const free = setup({ toolClass: 'look' });
    await free.run('outside', { waiting });
    expect(waiting).not.toHaveBeenCalled();

    const asked = setup({ toolClass: 'act' });
    void asked.run('outside', { waiting });
    await vi.waitFor(() => expect(asked.queue.listPending()).toHaveLength(1));
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it('takes the question down and runs nothing when the agent disconnects while it waits', async () => {
    const { queue, next, run } = setup({ toolClass: 'act' });
    const stop = new AbortController();
    const result = run('outside', { stopped: stop.signal });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    stop.abort();
    expect((await result).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(queue.listPending()).toEqual([]);
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps a waiting question when the mode changes; the new mode decides the next call', async () => {
    let mode: ApprovalMode = 'ask_for_changes';
    const queue = new ApprovalQueue();
    const next = vi.fn(async () => OK);
    const deps = { mode: () => mode };
    const first = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'A', connection: {} },
      { ...depsOf(queue), ...deps }, next);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    mode = 'full_auto';
    expect(queue.listPending()).toHaveLength(1);
    expect(next).not.toHaveBeenCalled();
    expect(await gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'A', connection: {} },
      { ...depsOf(queue), ...deps }, next)).toEqual(OK);
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: null });
    expect((await first).type).toBe('Error');
  });

  it('keeps questions from several agents apart: each answer reaches only its own call', async () => {
    const queue = new ApprovalQueue();
    const nextA = vi.fn(async () => OK);
    const nextB = vi.fn(async () => OK);
    const a = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'Claude Code', connection: {} }, depsOf(queue), nextA);
    const b = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'Codex', connection: {} }, depsOf(queue), nextB);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(2));
    const byAgent = Object.fromEntries(queue.listPending().map((q) => [q.agent_name, q.request_id]));
    queue.answer(byAgent.Codex, { choice: 'once' });
    expect(await b).toEqual(OK);
    expect(nextA).not.toHaveBeenCalled();
    queue.answer(byAgent['Claude Code'], { choice: 'deny', note: null });
    expect((await a).type).toBe('Error');
    expect(nextA).not.toHaveBeenCalled();
  });

  it('leaves an always-ask action whose handler asks for itself to that one question', async () => {
    const queue = new ApprovalQueue();
    const next = vi.fn(async () => OK);
    const deps = { ...depsOf(queue), classOf: () => 'always-ask' as const, asksItself: () => true };
    expect(await gateExternalAgentCall({ type: 'CredentialGet' }, { caller: 'outside', agentName: 'A', connection: {} }, deps, next)).toEqual(OK);
    expect(queue.listPending()).toEqual([]);

    const normal = { ...depsOf(queue), mode: () => 'ask' as const, asksItself: () => true };
    void gateExternalAgentCall({ type: 'EntryList' }, { caller: 'outside', agentName: 'A', connection: {} }, normal, next);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));

    const locked = { ...deps, openVault: () => null };
    expect(await gateExternalAgentCall({ type: 'CredentialGet' }, { caller: 'outside', agentName: 'A', connection: {} }, locked, next)).toEqual(LOCKED);
  });

  it('runs nothing after Once when the vault the question named is no longer the open one', async () => {
    for (const later of [null, { id: '/vaults/other.conduit', name: 'work' }]) {
      const queue = new ApprovalQueue();
      const next = vi.fn(async () => OK);
      let open: typeof VAULT | null = VAULT;
      const deps = { ...depsOf(queue), openVault: () => open };
      const result = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'A', connection: {} }, deps, next);
      await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
      open = later;
      queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
      expect([later, await result]).toEqual([later, LOCKED]);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('asks again when the risky command changed while the user answered, and runs only what the last answer saw', async () => {
    let text = 'rm notes.txt';
    const queue = new ApprovalQueue();
    const next = vi.fn(async () => OK);
    const deps = { ...depsOf(queue), mode: () => 'full_auto' as const, classOf: () => 'always-ask' as const, riskyText: () => text };
    const result = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'A', connection: {} }, deps, next);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    const [first] = queue.listPending();
    text = 'rm -rf /srv';
    queue.answer(first.request_id, { choice: 'once' });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    const [second] = queue.listPending();
    expect(second.request_id).not.toBe(first.request_id);
    expect(next).not.toHaveBeenCalled();
    queue.answer(second.request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('runs after Once when the same vault is still open', async () => {
    const queue = new ApprovalQueue();
    const next = vi.fn(async () => OK);
    let open: typeof VAULT | null = VAULT;
    const deps = { ...depsOf(queue), openVault: () => open };
    const result = gateExternalAgentCall({ type: 'TerminalExecute' }, { caller: 'outside', agentName: 'A', connection: {} }, deps, next);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    open = { id: VAULT.id, name: 'renamed' };
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
  });

  it('says nothing about a note when the user left none', async () => {
    const { queue, run } = setup({ toolClass: 'act' });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: null });
    expect((await result).payload).toEqual({
      code: 'APPROVAL_DENIED',
      message: 'The user did not allow this action (terminal_execute). Do not try it another way; ask the user what to do.',
    });
  });
});

describe('what the gate notes for the action log', () => {
  it('notes the mode when the mode lets a call run without asking', async () => {
    const { run } = setup({ mode: 'full_auto', toolClass: 'act' });
    const { notes, result } = collectApprovals(() => run());
    await result;
    expect(notes).toEqual([{ kind: 'mode', mode: 'full_auto' }]);
  });

  it('notes nothing for an agent Conduit started, or a call it refuses', async () => {
    const own = collectApprovals(() => setup({ mode: 'full_auto' }).run('conduit'));
    await own.result;
    const refused = collectApprovals(() => setup({ vault: null }).run());
    await refused.result;
    expect([own.notes, refused.notes]).toEqual([[], []]);
  });
});
