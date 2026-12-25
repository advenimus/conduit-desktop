// @vitest-environment node
// A question that was waiting when Conduit closed is asked again from Conduit's own record, through
// the same approval queue, as the chat's rules decide it now. The answer is recorded under the old
// call and carried, so the agent's call again is not asked twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatApprovals } from '../chat-approvals.js';
import { RestartAnswers } from '../restart-answers.js';
import { askAgain, type AskAgainDeps } from '../restart-question.js';
import type { DescribedCall } from '../chat-tool-approval.js';
import type { ApprovalMode, ChatEvent } from '../chat-events.js';
import type { PausedQuestion } from '../chat-pause.js';

const CHAT = { id: 'chat-1', name: 'Set up router VPN' };
const VAULT = { id: 'vault-a', name: 'Personal' };
const INPUT = { connection_id: 'old-session', selector: '#save' };
const QUESTION: PausedQuestion = {
  id: 'toolu_old',
  tool: 'web_click',
  input: INPUT,
  kind: 'normal',
  vault: VAULT,
  detail: { type: 'tool_call', tool: 'web_click', tool_class: 'act', target: 'Router admin', summary: 'Click Save' },
};
const DESCRIBED: Extract<DescribedCall, { kind: 'ask' }> = {
  kind: 'ask',
  toolClass: 'act',
  vault: VAULT,
  targetId: 'old-session',
  assetId: 'entry:router',
  detail: { type: 'tool_call', tool: 'web_click', tool_class: 'act', target: 'Router admin', summary: 'Click Save' },
};

function setUp(over: Partial<AskAgainDeps> = {}, mode: ApprovalMode = 'ask_for_changes') {
  const queue = new ApprovalQueue();
  const rules = new ChatApprovals(() => true);
  const ruleEvents: ChatEvent[] = [];
  rules.begin(CHAT.id, mode, (e) => ruleEvents.push(e));
  const restart = new RestartAnswers();
  const events: ChatEvent[] = [];
  const described: Array<[string, unknown]> = [];
  const deps: AskAgainDeps = {
    describe: (tool, input) => {
      described.push([tool, input]);
      return DESCRIBED;
    },
    queue,
    rules,
    restart,
    agentName: 'Claude',
    ...over,
  };
  const stop = new AbortController();
  const ask = (question: PausedQuestion = QUESTION) => askAgain(deps, CHAT, question, (e) => events.push(e), stop.signal);
  const answerWith = async (answer: Parameters<ApprovalQueue['answer']>[1]) => {
    await vi.advanceTimersByTimeAsync(0);
    queue.answer(queue.listPending()[0].request_id, answer);
  };
  return { queue, rules, ruleEvents, restart, events, described, ask, answerWith, stop };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a question asked again after a restart', () => {
  it('asks in the approval queue as the chat asks now, describing the call afresh', async () => {
    const { queue, ask, described } = setUp();
    void ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(described).toEqual([['web_click', INPUT]]);
    expect(queue.listPending()).toEqual([
      expect.objectContaining({ kind: 'normal', choices: ['once', 'asset_in_chat', 'deny'], chat: CHAT, agent_name: 'Claude', vault: VAULT, mode: 'ask_for_changes', detail: DESCRIBED.detail }),
    ]);
  });

  it('on Once records the answer under the old call and carries it for the call again', async () => {
    const { ask, answerWith, events, restart, rules } = setUp();
    const outcome = ask();
    await answerWith({ choice: 'once' });
    expect(await outcome).toEqual({ question: QUESTION, result: 'allowed', message: null });
    expect(events).toEqual([{ type: 'question_answered', id: 'toolu_old', choice: 'once', note: null, by: { via: 'conduit', phone: null, verified: false } }]);
    expect(rules.decide(CHAT.id, { toolClass: 'act', vaultId: VAULT.id, assetId: 'entry:router' })).toBe('ask_normal');
    expect(restart.take(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'normal' })).toEqual({ choice: 'once' });
  });

  it('on Deny records the note, carries the denial and gives the agent the usual words', async () => {
    const { ask, answerWith, events, restart } = setUp();
    const outcome = ask();
    await answerWith({ choice: 'deny', note: 'wait for me' });
    expect(await outcome).toEqual({
      question: QUESTION,
      result: 'denied',
      message: 'The user did not allow this action (web_click). Their note: wait for me. Do not try it another way; ask the user what to do.',
    });
    expect(events).toEqual([{ type: 'question_answered', id: 'toolu_old', choice: 'deny', note: 'wait for me', by: { via: 'conduit', phone: null, verified: false } }]);
    expect(restart.take(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'normal' })).toEqual({ choice: 'deny', note: 'wait for me' });
  });

  it('on "This asset in this chat" adds the rule for the asset, as a question in the chat does', async () => {
    const { ask, answerWith, ruleEvents, rules } = setUp();
    const outcome = ask();
    await answerWith({ choice: 'asset_in_chat' });
    expect((await outcome)?.result).toBe('allowed');
    expect(ruleEvents.at(-1)).toEqual({ type: 'asset_allowed', vault_id: VAULT.id, asset_id: 'entry:router', tool_class: 'act' });
    expect(rules.decide(CHAT.id, { toolClass: 'act', vaultId: VAULT.id, assetId: 'entry:router' })).toBe('run');
  });

  it('asks an always-ask action as one, with Once and Deny only, whatever it was asked as before', async () => {
    const always: DescribedCall = { ...DESCRIBED, toolClass: 'always-ask', detail: { ...DESCRIBED.detail, tool_class: 'always-ask' } };
    const { ask, queue, restart, answerWith } = setUp({ describe: () => always }, 'full_auto');
    const outcome = ask();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.listPending()[0]).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'] });
    await answerWith({ choice: 'once' });
    await outcome;
    expect(restart.take(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'always_ask' })).toEqual({ choice: 'once' });
  });

  it('asks nothing when the chat would now run the call, and lets the call again run by the mode', async () => {
    const { ask, queue, events, restart } = setUp({}, 'full_auto');
    expect(await ask()).toEqual({ question: QUESTION, result: 'allowed', message: null });
    expect(queue.listPending()).toEqual([]);
    expect(events).toEqual([{ type: 'question_taken_down', id: 'toolu_old', reason: 'process_ended' }]);
    expect(restart.take(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'normal' })).toBeNull();
  });

  it('cannot ask when the call is refused now, or no vault is open, and says why', async () => {
    const refused = setUp({ describe: () => ({ kind: 'refused', message: 'That vault is locked.' }) });
    expect(await refused.ask()).toEqual({ question: QUESTION, result: 'cannot', message: 'That vault is locked.' });
    expect(refused.events).toEqual([{ type: 'question_taken_down', id: 'toolu_old', reason: 'process_ended' }]);

    const closed = setUp({ describe: () => ({ ...DESCRIBED, vault: null }) as DescribedCall });
    const outcome = await closed.ask();
    expect(outcome?.result).toBe('cannot');
    expect(outcome?.message).toMatch(/No vault is open/);
    expect(closed.queue.listPending()).toEqual([]);
  });

  it('cannot ask about a call whose saved input is not an object', async () => {
    const { ask, described } = setUp();
    for (const input of ['df -h', null, ['df', '-h']]) {
      expect(await ask({ ...QUESTION, input })).toEqual({ question: { ...QUESTION, input }, result: 'cannot', message: 'Conduit could not read what the call was given.' });
    }
    expect(described).toEqual([]);
  });

  it('takes the question down and carries nothing when the chat closes while it waits', async () => {
    const { ask, stop, queue, events, restart } = setUp();
    const outcome = ask();
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    expect(await outcome).toBeNull();
    expect(queue.listPending()).toEqual([]);
    expect(events).toEqual([{ type: 'question_taken_down', id: 'toolu_old', reason: 'chat_closed' }]);
    expect(restart.take(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'normal' })).toBeNull();
  });
});
