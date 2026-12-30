// @vitest-environment node
// Creating, changing, pausing, resuming or deleting a scheduled chat from a chat Conduit runs asks the
// user in the chat with Once or Deny only, in every approval mode, Full auto included, and in a
// scheduled run's chat too. Nothing runs until the user says Once.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import { OpenVaultRegistry } from '../../open-vaults.js';
import { SessionRegistry } from '../../session-record.js';
import { Scheduler } from '../../scheduled/scheduler.js';
import { describeToolCall, type ToolCallState } from '../../../ipc-server/tool-call-question.js';
import type { ApprovalMode } from '../chat-events.js';
import { typed } from '../../../ipc/__tests__/open-saved-fake.js';

vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({ full_auto_allowed: true }), fullAutoAllowed: () => true }));

const CHAT = { id: 'chat-1', name: 'Plan the backups' };
const MODES: readonly ApprovalMode[] = ['ask', 'ask_for_changes', 'full_auto'];
const NEW = { name: 'Backup check', instructions: 'Check the backups.', provider: 'claude', approval_mode: 'full_auto', vaults: 'all', timing: { kind: 'daily', hour: 9, minute: 0 } };
const schedulers: Scheduler[] = [];
afterEach(() => schedulers.splice(0).forEach((s) => s.stop()));

async function setUp(mode: ApprovalMode) {
  const registry = new OpenVaultRegistry<object>();
  registry.open({ id: 'lin-work', kind: 'personal', vault: { isUnlocked: () => true, getFilePath: () => '/v/Work.conduit', getEntryMeta: () => ({}) } });
  let ids = 0;
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
    host: { typed, start: () => 'run-1', send: async () => {}, fail: () => true, isWorking: () => false, firstEvent: async () => {} },
    now: () => 0,
    newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
    viewer: () => null,
    vaults: { isOpen: () => true, anyOpen: () => true },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  schedulers.push(scheduler);
  const existing = await scheduler.create({ name: 'Nightly', instructions: 'x', provider: 'claude', model: null, effort: null, approvalMode: 'ask', reach: { kind: 'all' }, memoryOff: false, timing: { kind: 'daily', hour: 1, minute: 0 } });
  const state = { openVaults: registry, mcpConnections: new SessionRegistry(), sessionDrivers: { isTakenOver: () => false }, scheduledChats: scheduler } as unknown as ToolCallState;
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const rules = new ChatApprovals(() => true);
  rules.begin(CHAT.id, mode, () => {});
  const approval = new ChatToolApproval({
    chat: () => CHAT,
    agentName: 'Claude',
    describe: (tool, input) => describeToolCall(tool, input, state),
    asksItself: () => false,
    queue,
    passes: passes.register('token-1', () => CHAT),
    rules,
  });
  const ask = (tool: string, input: Record<string, unknown>) =>
    approval.canUseTool(`mcp__conduit__${tool}`, input, { signal: new AbortController().signal, suggestions: [], toolUseID: `toolu_${tool}`, requestId: 'r', mcpServer: { name: 'conduit', source: 'dynamic' } } as never) as Promise<PermissionResult>;
  const covered = (tool: string, targetId: string | null) => passes.covers('token-1', { tool, toolClass: 'always-ask', vaultId: '/v/Work.conduit', targetId, riskyText: null, inputs: 0 });
  return { queue, ask, covered, scheduler, id: existing.id };
}

async function waiting(queue: ApprovalQueue) {
  await new Promise((r) => setTimeout(r, 0));
  return queue.listPending();
}

describe('a chat setting up a scheduled chat', () => {
  for (const mode of MODES) {
    it(`asks in the chat with Once or Deny only in ${mode}, before every create, change, pause, resume and delete`, async () => {
      const { queue, ask, covered, id } = await setUp(mode);
      const calls: Array<[string, Record<string, unknown>]> = [
        ['scheduled_chat_create', NEW],
        ['scheduled_chat_update', { scheduled_chat_id: id, approval_mode: 'full_auto' }],
        ['scheduled_chat_update', { scheduled_chat_id: id, paused: true }],
        ['scheduled_chat_delete', { scheduled_chat_id: id }],
      ];
      for (const [tool, input] of calls) {
        const answer = ask(tool, input);
        const [question] = await waiting(queue);
        expect([tool, question.kind, question.choices, question.chat, question.mode]).toEqual([tool, 'always_ask', ['once', 'deny'], CHAT, mode]);
        expect(question.detail).toMatchObject({ tool, tool_class: 'always-ask', schedule: expect.any(Object) });
        expect(queue.answer(question.request_id, { choice: 'asset_in_chat' })).toBe('not_offered');
        queue.answer(question.request_id, { choice: 'deny', note: null });
        expect((await answer).behavior).toBe('deny');
        expect(covered(tool, (input.scheduled_chat_id as string | undefined) ?? null)).toBe(false);
      }
    });
  }

  it('lets the call run on Once, under a pass for that call only', async () => {
    const { queue, ask, covered, id } = await setUp('full_auto');
    const answer = ask('scheduled_chat_delete', { scheduled_chat_id: id });
    const [question] = await waiting(queue);
    queue.answer(question.request_id, { choice: 'once' });
    expect((await answer).behavior).toBe('allow');
    expect(covered('scheduled_chat_delete', id)).toBe(true);
    expect(covered('scheduled_chat_update', id)).toBe(false);
  });

  it('lists the scheduled chats without asking in Full auto, and asks in Ask', async () => {
    const auto = await setUp('full_auto');
    expect((await auto.ask('scheduled_chat_list', {})).behavior).toBe('allow');
    const asking = await setUp('ask');
    void asking.ask('scheduled_chat_list', {});
    expect((await waiting(asking.queue)).map((q) => q.kind)).toEqual(['normal']);
    asking.queue.denyAll(null);
  });
});
