// @vitest-environment node
// The main-process side of a chat's approvals. A request carrying a chat's session token runs only
// under a pass the user's answer opened in the chat; anything else from that token asks the user
// here, in the chat, before it runs. Requests from any other caller pass through untouched.
import { describe, expect, it, vi } from 'vitest';
import { gateChatCall, type ChatGateDeps } from '../chat-call-gate.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { ToolCallPasses } from '../../services/chats/tool-call-passes.js';
import type { ToolClass } from '../../services/ai/tool-classes.js';
import { currentChat } from '../../services/request-caller.js';
import { collectApprovals } from '../../services/action-log/action-context.js';

const CHAT = { id: 'chat-1', name: 'Patch the web servers' };
const VAULT = { id: 'vault-a', name: 'Northwind IT' };
const OK = { type: 'Success' as const, payload: { ran: true } };
const LOCKED = { type: 'Error' as const, payload: { code: 'VAULT_LOCKED', message: 'locked' } };
const EXECUTE = { type: 'TerminalExecute', payload: { session_id: 'session-1', command: 'df -h' }, token: 'chat-token' };

function setup(opts: { toolClass?: ToolClass; vault?: () => typeof VAULT | null; asksItself?: boolean } = {}) {
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const book = passes.register('chat-token', () => CHAT);
  const deps: ChatGateDeps = {
    passes,
    classOf: () => opts.toolClass ?? 'act',
    questionVault: opts.vault ?? (() => VAULT),
    target: () => 'session-1',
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
  const run = (request: { type: string; payload?: Record<string, unknown>; token?: unknown } = EXECUTE, stopped?: AbortSignal) =>
    gateChatCall(request, { agentName: 'Claude', connection: { waiting, stopped } }, deps, next);
  return { queue, book, next, run, waiting, chatSeen };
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

  it('asks the user in the chat when no pass covers it, and runs it on Once', async () => {
    const { queue, next, run, waiting } = setup();
    const result = run();
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    expect(queue.listPending()[0]).toMatchObject({
      kind: 'normal',
      choices: ['once', 'deny'],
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

describe('a request from anyone else', () => {
  it('passes through untouched, as no chat', async () => {
    const { queue, next, run, chatSeen } = setup();
    expect(await run({ ...EXECUTE, token: 'another-token' })).toEqual(OK);
    expect(await run({ ...EXECUTE, token: undefined })).toEqual(OK);
    expect(next).toHaveBeenCalledTimes(2);
    expect(queue.listPending()).toEqual([]);
    expect(chatSeen).toEqual([null, null]);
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
