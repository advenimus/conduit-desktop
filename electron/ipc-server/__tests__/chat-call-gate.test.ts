// @vitest-environment node
// The main-process side of a chat's approvals. A request carrying a chat's session token runs under a
// pass the user's answer opened in the chat, or when the chat's mode or a "This asset in this chat"
// answer lets it; anything else from that token asks the user here, in the chat, before it runs.
// Requests from any other caller pass through untouched.
import { describe, expect, it, vi } from 'vitest';
import { gateChatCall, type ChatGateDeps } from '../chat-call-gate.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { ToolCallPasses } from '../../services/chats/tool-call-passes.js';
import { ChatApprovals } from '../../services/chats/chat-approvals.js';
import type { ApprovalMode } from '../../services/ai/approval-mode.js';
import type { ToolClass } from '../../services/ai/tool-classes.js';
import { currentChat, type Caller } from '../../services/request-caller.js';
import { collectApprovals } from '../../services/action-log/action-context.js';

const CHAT = { id: 'chat-1', name: 'Patch the web servers' };
const VAULT = { id: 'vault-a', name: 'Northwind IT' };
const OK = { type: 'Success' as const, payload: { ran: true } };
const LOCKED = { type: 'Error' as const, payload: { code: 'VAULT_LOCKED', message: 'locked' } };
const EXECUTE = { type: 'TerminalExecute', payload: { session_id: 'session-1', command: 'df -h' }, token: 'chat-token' };

function setup(opts: { toolClass?: ToolClass; vault?: () => typeof VAULT | null; asksItself?: boolean; mode?: ApprovalMode; asset?: string | null; provider?: 'claude' | 'codex'; riskyText?: () => string | null } = {}) {
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const book = passes.register('chat-token', () => CHAT, opts.provider);
  const rules = new ChatApprovals(() => true);
  rules.begin(CHAT.id, opts.mode ?? 'ask', () => {});
  const deps: ChatGateDeps = {
    passes,
    classOf: () => opts.toolClass ?? 'act',
    riskyText: opts.riskyText ?? (() => null),
    inputs: () => 0,
    questionVault: opts.vault ?? (() => VAULT),
    target: () => 'session-1',
    asset: () => (opts.asset === undefined ? 'entry:web-01' : opts.asset),
    rules,
    describe: (_r, toolClass) => ({ type: 'tool_call', tool: 'terminal_execute', tool_class: toolClass, target: 'web-01', summary: 'df -h' }),
    asksItself: () => opts.asksItself ?? false,
    lockedResponse: () => LOCKED,
    queue,
  };
  const chatSeen: unknown[] = [];
  const next = vi.fn(async () => {
    chatSeen.push(currentChat());
    return OK;
  });
  const waiting = vi.fn();
  const run = (request: { type: string; payload?: Record<string, unknown>; token?: unknown } = EXECUTE, stopped?: AbortSignal, caller: Caller = 'conduit') =>
    gateChatCall(request, { caller, agentName: 'Claude', connection: { waiting, stopped } }, deps, next);
  return { queue, book, rules, next, run, waiting, chatSeen };
}

const allow = (book: ReturnType<ToolCallPasses['register']>) =>
  book.open({ toolUseId: 'toolu_1', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1' });

describe("a request from a chat's session token", () => {
  it('runs at once under the pass the user opened in the chat, as that chat', async () => {
    const { queue, book, next, run, chatSeen } = setup();
    allow(book);
    expect(await run()).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(1);
    expect(queue.listPending()).toEqual([]);
    expect(chatSeen).toEqual([CHAT]);
  });

  it("notes in the action log that the user's Once in the chat allowed it", async () => {
    const { book, run } = setup();
    allow(book);
    const covered = collectApprovals(() => run());
    await covered.result;
    expect(covered.notes).toEqual([{ kind: 'answer', choice: 'once' }]);
  });

  it('notes what opened the pass: the mode, or the question and who answered it', async () => {
    const byMode = setup();
    byMode.book.open({ toolUseId: 't', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1', allowedBy: { kind: 'mode', mode: 'full_auto' } });
    const mode = collectApprovals(() => byMode.run());
    await mode.result;
    expect(mode.notes).toEqual([{ kind: 'mode', mode: 'full_auto' }]);

    const answered = { kind: 'answer', choice: 'once', asked: { kind: 'normal', about: 'tool_call', mode: 'ask' }, by: { via: 'phone', phone: 'Pocket', verified: false } } as const;
    const byAnswer = setup();
    byAnswer.book.open({ toolUseId: 't', tool: 'terminal_execute', vaultId: 'vault-a', targetId: 'session-1', allowedBy: answered });
    const answer = collectApprovals(() => byAnswer.run());
    await answer.result;
    expect(answer.notes).toEqual([answered]);
  });

  it('notes the chat that sent it, with its provider', async () => {
    const { book, run } = setup({ provider: 'codex' });
    allow(book);
    const covered = collectApprovals(() => run());
    await covered.result;
    expect(covered.chat()).toEqual({ ...CHAT, provider: 'codex' });
  });

  it('asks the user in the chat when no pass covers it, and runs it on Once', async () => {
    const { queue, next, run, waiting } = setup();
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0]).toMatchObject({
      kind: 'normal',
      choices: ['once', 'asset_in_chat', 'deny'],
      mode: 'ask',
      chat: CHAT,
      vault: VAULT,
      agent_name: 'Claude',
      detail: { tool: 'terminal_execute', target: 'web-01', summary: 'df -h' },
    });
    expect(waiting).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
  });

  it('refuses with the note on Deny and runs nothing', async () => {
    const { queue, next, run } = setup();
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: 'not on prod' });
    expect(await result).toEqual({
      type: 'Error',
      payload: { code: 'APPROVAL_DENIED', message: 'The user did not allow this action (terminal_execute). Their note: not on prod. Do not try it another way; ask the user what to do.' },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('asks an always-ask question with Once or Deny', async () => {
    const { queue, run } = setup({ toolClass: 'always-ask' });
    void run({ type: 'CredentialDelete', payload: { id: 'c-1' }, token: 'chat-token' });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0]).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'] });
  });

  it('asks when the pass was for another vault', async () => {
    const { queue, book, next, run } = setup({ vault: () => ({ id: 'vault-b', name: 'Home' }) });
    allow(book);
    void run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses when no vault is open, without asking', async () => {
    const { queue, next, run } = setup({ vault: () => null });
    expect(await run()).toEqual(LOCKED);
    expect(queue.listPending()).toEqual([]);
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses when the vault the user answered for is gone by then', async () => {
    let vault: typeof VAULT | null = VAULT;
    const { queue, next, run } = setup({ vault: () => vault });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    vault = { id: 'vault-b', name: 'Home' };
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(LOCKED);
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses when every vault closed while the user answered', async () => {
    let vault: typeof VAULT | null = VAULT;
    const { queue, next, run } = setup({ vault: () => vault });
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    vault = null;
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(LOCKED);
    expect(next).not.toHaveBeenCalled();
  });

  it('asks again when the risky command changed while the user answered, and runs only what the last answer saw', async () => {
    let text = 'rm notes.txt';
    const { queue, next, run } = setup({ toolClass: 'always-ask', mode: 'full_auto', riskyText: () => text });
    const result = run();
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

  it('takes the question down when the caller stops waiting', async () => {
    const { queue, next, run } = setup();
    const stop = new AbortController();
    const result = run(EXECUTE, stop.signal);
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    stop.abort();
    expect(queue.listPending()).toEqual([]);
    expect((await result).type).toBe('Error');
    expect(next).not.toHaveBeenCalled();
  });

  it('leaves a request whose handler asks the user itself to that question, asked in the chat', async () => {
    const { queue, next, run, chatSeen } = setup({ asksItself: true, toolClass: 'always-ask' });
    expect(await run({ type: 'CredentialGet', payload: { id: 'c-1', reveal: true }, token: 'chat-token' })).toEqual(OK);
    expect(queue.listPending()).toEqual([]);
    expect(next).toHaveBeenCalledTimes(1);
    expect(chatSeen).toEqual([CHAT]);
  });
});

describe("a chat's approval mode in the main process", () => {
  async function outcome(mode: ApprovalMode, toolClass: ToolClass) {
    const { queue, next, run } = setup({ mode, toolClass });
    const noted = collectApprovals(() => run());
    await vi.waitFor(() => expect(queue.listPending().length + next.mock.calls.length).toBe(1));
    return { asked: queue.listPending()[0]?.kind ?? null, ran: next.mock.calls.length === 1, noted };
  }

  it('asks exactly the classes each mode asks about, and runs the rest at once', async () => {
    const table: Record<ApprovalMode, Record<ToolClass, string | null>> = {
      ask: { look: 'normal', act: 'normal', 'always-ask': 'always_ask' },
      ask_for_changes: { look: null, act: 'normal', 'always-ask': 'always_ask' },
      full_auto: { look: null, act: null, 'always-ask': 'always_ask' },
    };
    for (const mode of Object.keys(table) as ApprovalMode[]) {
      for (const toolClass of ['look', 'act', 'always-ask'] as const) {
        const { asked, ran } = await outcome(mode, toolClass);
        expect([mode, toolClass, asked, ran]).toEqual([mode, toolClass, table[mode][toolClass], table[mode][toolClass] === null]);
      }
    }
  });

  it('notes in the action log that the mode allowed it', async () => {
    const { noted } = await outcome('full_auto', 'act');
    await noted.result;
    expect(noted.notes).toEqual([{ kind: 'mode', mode: 'full_auto' }]);
  });

  it('runs what an earlier "This asset in this chat" covers, noting that answer', async () => {
    const { rules, queue, next, run } = setup();
    rules.allowAsset(CHAT.id, { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' });
    const noted = collectApprovals(() => run());
    expect(await noted.result).toEqual(OK);
    expect(noted.notes).toEqual([{ kind: 'answer', choice: 'asset_in_chat' }]);
    expect(queue.listPending()).toEqual([]);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('asks again for another asset or another vault', async () => {
    for (const opts of [{ asset: 'entry:db-01' }, { vault: () => ({ id: 'vault-b', name: 'Home' }) }]) {
      const { rules, queue, run } = setup(opts);
      rules.allowAsset(CHAT.id, { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' });
      void run();
      await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    }
  });

  it('adds the answer "This asset in this chat" to the chat, and runs the request', async () => {
    const { rules, queue, run } = setup();
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    queue.answer(queue.listPending()[0].request_id, { choice: 'asset_in_chat' });
    expect(await result).toEqual(OK);
    expect(rules.decide(CHAT.id, { toolClass: 'act', vaultId: 'vault-a', assetId: 'entry:web-01' })).toBe('run');
  });

  it('adds nothing to the chat on Once', async () => {
    const { rules, queue, run } = setup();
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    expect(await result).toEqual(OK);
    expect(rules.decide(CHAT.id, { toolClass: 'act', vaultId: 'vault-a', assetId: 'entry:web-01' })).toBe('ask_normal');
  });

  it('offers only Once or Deny for a request that names no asset', async () => {
    const { queue, run } = setup({ asset: null });
    void run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0].choices).toEqual(['once', 'deny']);
  });

  it('asks an always-ask request on a covered asset, with Once or Deny', async () => {
    const { rules, queue, run } = setup({ toolClass: 'always-ask', mode: 'full_auto' });
    rules.allowAsset(CHAT.id, { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' });
    void run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0]).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'] });
  });
});

describe('a request from anyone else', () => {
  it('passes through untouched, as no chat', async () => {
    const { queue, next, run, chatSeen } = setup();
    expect(await run({ ...EXECUTE, token: 'another-token' }, undefined, 'outside')).toEqual(OK);
    expect(await run({ ...EXECUTE, token: undefined }, undefined, 'outside')).toEqual(OK);
    expect(await run({ ...EXECUTE, token: 'terminal-token' }, undefined, 'terminal')).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(3);
    expect(queue.listPending()).toEqual([]);
    expect(chatSeen).toEqual([null, null, null]);
  });
});

describe("a request with a chat's session token whose chat has no approvals in this app", () => {
  it('is refused, without running or asking', async () => {
    const { queue, next, run } = setup();
    expect(await run({ ...EXECUTE, token: 'unregistered-chat-token' })).toEqual({
      type: 'Error',
      payload: { code: 'CHAT_NOT_READY', message: "This chat can't ask the user about its tools, so they don't run." },
    });
    expect(next).not.toHaveBeenCalled();
    expect(queue.listPending()).toEqual([]);
  });
});

describe('a request from the token of a chat that ended', () => {
  it('is refused, without asking', async () => {
    const { book, queue, next, run } = setup();
    allow(book);
    book.release();
    expect(await run()).toEqual({ type: 'Error', payload: { code: 'CHAT_ENDED', message: 'This chat has ended, so its tools no longer run.' } });
    expect(next).not.toHaveBeenCalled();
    expect(queue.listPending()).toEqual([]);
  });
});
