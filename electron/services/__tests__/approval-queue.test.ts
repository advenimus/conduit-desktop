// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalQueue, ASKER_GONE_NOTE, DENY_NOTE_MAX, parseAnswer, type QuestionInput } from '../approval-queue.js';
import { runAsCaller, runInChat } from '../request-caller.js';
import { collectApprovals } from '../action-log/action-context.js';

const VAULT = { id: '/vaults/work.conduit', name: 'work' };
const DAY_MS = 24 * 60 * 60 * 1000;

function reveal(overrides: Partial<QuestionInput> = {}): QuestionInput {
  return {
    kind: 'always_ask',
    vault: VAULT,
    agent_name: 'Claude Code',
    detail: { type: 'reveal', secret_kind: 'secret', target_id: 's1', target_name: 'Local admin', owner_name: 'web-01', purpose: 'read it out' },
    ...overrides,
  };
}

/** Settles the promise's state without waiting on it: 'waiting' while it is still pending. */
async function stateOf<T>(promise: Promise<T>): Promise<T | 'waiting'> {
  return Promise.race([promise, Promise.resolve('waiting' as const)]);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ApprovalQueue', () => {
  it('keeps a question waiting however much time passes', async () => {
    const queue = new ApprovalQueue();
    queue.setNotifier({ asked: vi.fn(), answered: vi.fn() });
    const answer = queue.ask(reveal());
    await vi.advanceTimersByTimeAsync(30 * DAY_MS);
    expect(await stateOf(answer)).toBe('waiting');
    expect(queue.listPending()).toHaveLength(1);
  });

  it('keeps a question waiting when nothing can show it, and lists it for a window opened later', async () => {
    const queue = new ApprovalQueue();
    const answer = queue.ask(reveal());
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(await stateOf(answer)).toBe('waiting');
    expect(queue.listPending()).toEqual([expect.objectContaining({ agent_name: 'Claude Code', vault: VAULT })]);
  });

  it('gives the first answer to the asker and ignores later ones', async () => {
    const queue = new ApprovalQueue();
    const answered = vi.fn();
    queue.setNotifier({ asked: vi.fn(), answered });
    const answer = queue.ask(reveal());
    const [{ request_id }] = queue.listPending();

    expect(queue.answer(request_id, { choice: 'deny', note: 'not now' })).toBe('accepted');
    expect(queue.answer(request_id, { choice: 'once' })).toBe('not_waiting');

    expect(await answer).toEqual({ choice: 'deny', note: 'not now' });
    expect(answered).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledWith(request_id, { choice: 'deny', note: 'not now' }, { via: 'conduit', phone: null, verified: false }, expect.objectContaining({ request_id }));
    expect(queue.listPending()).toEqual([]);
  });

  it('offers Once, This asset in this chat, or Deny on a normal question', () => {
    const queue = new ApprovalQueue();
    void queue.ask(reveal({ kind: 'normal' }));
    expect(queue.listPending()[0].choices).toEqual(['once', 'asset_in_chat', 'deny']);
  });

  it('offers only Once or Deny on an always-ask question', () => {
    const queue = new ApprovalQueue();
    void queue.ask(reveal({ kind: 'always_ask' }));
    expect(queue.listPending()[0].choices).toEqual(['once', 'deny']);
  });

  it('refuses This asset in this chat on an always-ask question and keeps it waiting', async () => {
    const queue = new ApprovalQueue();
    const answer = queue.ask(reveal({ kind: 'always_ask' }));
    const [{ request_id }] = queue.listPending();
    expect(queue.answer(request_id, { choice: 'asset_in_chat' })).toBe('not_offered');
    expect(await stateOf(answer)).toBe('waiting');
    expect(queue.answer(request_id, { choice: 'once' })).toBe('accepted');
    expect(await answer).toEqual({ choice: 'once' });
  });

  it('takes This asset in this chat on a normal question', async () => {
    const queue = new ApprovalQueue();
    const answer = queue.ask(reveal({ kind: 'normal' }));
    expect(queue.answer(queue.listPending()[0].request_id, { choice: 'asset_in_chat' })).toBe('accepted');
    expect(await answer).toEqual({ choice: 'asset_in_chat' });
  });

  it('shows each question, with its vault, to whatever can show it', () => {
    const queue = new ApprovalQueue();
    const asked = vi.fn();
    queue.setNotifier({ asked, answered: vi.fn() });
    void queue.ask(reveal());
    expect(asked).toHaveBeenCalledWith(queue.listPending()[0]);
    expect(asked.mock.calls[0][0]).toMatchObject({ vault: VAULT, kind: 'always_ask', detail: { target_name: 'Local admin' } });
  });

  it.each([
    ['no vault id', { id: '', name: 'work' }],
    ['no vault name', { id: '/vaults/work.conduit', name: '  ' }],
  ])('refuses a question with %s', (_label, vault) => {
    const queue = new ApprovalQueue();
    expect(() => queue.ask(reveal({ vault }))).toThrow(/vault/);
    expect(queue.listPending()).toEqual([]);
  });

  it('denies every waiting question about a vault at once, with a note, when told to (the vault locked)', async () => {
    const queue = new ApprovalQueue();
    const answered = vi.fn();
    queue.setNotifier({ asked: vi.fn(), answered });
    const first = queue.ask(reveal());
    const second = queue.ask(reveal({ kind: 'normal' }));
    queue.denyFor([VAULT.id], 'The vault locked');
    expect(await first).toEqual({ choice: 'deny', note: 'The vault locked' });
    expect(await second).toEqual({ choice: 'deny', note: 'The vault locked' });
    expect(answered).toHaveBeenCalledTimes(2);
    expect(queue.listPending()).toEqual([]);
  });

  it('a lock of one vault denies only the questions about that vault', async () => {
    const queue = new ApprovalQueue();
    const aboutWork = queue.ask(reveal());
    const aboutHome = queue.ask(reveal({ vault: { id: '/vaults/home.conduit', name: 'home' } }));
    const aboutTeam = queue.ask(reveal({ vault: { id: 'tv-1', name: 'Clinic' } }));
    queue.denyFor(['/vaults/work.conduit', 'tv-1'], 'The vault locked.');
    expect(await aboutWork).toEqual({ choice: 'deny', note: 'The vault locked.' });
    expect(await aboutTeam).toEqual({ choice: 'deny', note: 'The vault locked.' });
    expect(await stateOf(aboutHome)).toBe('waiting');
    expect(queue.listPending().map((q) => q.vault.name)).toEqual(['home']);
  });

  it('says an unknown question is not waiting', () => {
    expect(new ApprovalQueue().answer('nope', { choice: 'once' })).toBe('not_waiting');
  });
});

describe('parseAnswer', () => {
  it('reads Once and This asset in this chat, dropping any note', () => {
    expect(parseAnswer({ choice: 'once', note: 'ignored' })).toEqual({ choice: 'once' });
    expect(parseAnswer({ choice: 'asset_in_chat' })).toEqual({ choice: 'asset_in_chat' });
  });

  it('reads Deny with its note trimmed, and no note as null', () => {
    expect(parseAnswer({ choice: 'deny', note: '  use the ref instead  ' })).toEqual({ choice: 'deny', note: 'use the ref instead' });
    expect(parseAnswer({ choice: 'deny', note: '   ' })).toEqual({ choice: 'deny', note: null });
    expect(parseAnswer({ choice: 'deny', note: 42 })).toEqual({ choice: 'deny', note: null });
    expect(parseAnswer({ choice: 'deny' })).toEqual({ choice: 'deny', note: null });
  });

  it('cuts a long note', () => {
    expect(DENY_NOTE_MAX).toBe(500);
    const answer = parseAnswer({ choice: 'deny', note: 'x'.repeat(600) });
    expect(answer).toEqual({ choice: 'deny', note: 'x'.repeat(500) });
  });

  it.each([[null], [undefined], ['once'], [{}], [{ choice: 'always' }], [{ choice: 'approve' }]])('refuses %j', (raw) => {
    expect(parseAnswer(raw)).toBeNull();
  });
});

describe('questions from external agents when "Allow external agents" is turned off', () => {
  it('denies only the questions asked while serving an outside program, with the note', async () => {
    const queue = new ApprovalQueue();
    const fromOutside = runAsCaller('outside', () => queue.ask(reveal({ agent_name: 'some program' })));
    const fromConduit = runAsCaller('conduit', () => queue.ask(reveal({ agent_name: 'Claude' })));
    const untagged = queue.ask(reveal());

    queue.denyFromOutside('External agents were turned off.');

    expect(await stateOf(fromOutside)).toEqual({ choice: 'deny', note: 'External agents were turned off.' });
    expect(await stateOf(fromConduit)).toBe('waiting');
    expect(await stateOf(untagged)).toBe('waiting');
    expect(queue.listPending().map((q) => q.agent_name)).toEqual(['Claude', 'Claude Code']);
  });

  it("tags a question asked after an await inside the outside program's request", async () => {
    const queue = new ApprovalQueue();
    const answer = runAsCaller('outside', async () => {
      await Promise.resolve();
      return queue.ask(reveal());
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.listPending()).toHaveLength(1);
    queue.denyFromOutside(null);
    expect(queue.listPending()).toHaveLength(0);
    expect(await answer).toEqual({ choice: 'deny', note: null });
  });
});

describe('who names the asking agent', () => {
  it('marks the name self-declared only for an outside program', () => {
    const queue = new ApprovalQueue();
    void runAsCaller('outside', () => queue.ask(reveal({ agent_name: 'some program' })));
    void runAsCaller('terminal', () => queue.ask(reveal({ agent_name: 'Claude Code in a terminal' })));
    void runAsCaller('conduit', () => runInChat({ id: 'c1', name: 'Disks' }, () => queue.ask(reveal({ agent_name: 'Claude' }))));
    void queue.ask(reveal({ agent_name: 'untagged' }));
    expect(queue.listPending().map((q) => [q.agent_name, q.self_declared])).toEqual([
      ['some program', true],
      ['Claude Code in a terminal', false],
      ['Claude', false],
      ['untagged', false],
    ]);
  });
});

describe('a question whose asker stops waiting', () => {
  it('is taken down with a Deny the moment the asker stops waiting', async () => {
    const queue = new ApprovalQueue();
    const answered = vi.fn();
    queue.setNotifier({ asked: vi.fn(), answered });
    const stop = new AbortController();
    const answer = queue.ask(reveal(), stop.signal);
    const [{ request_id }] = queue.listPending();

    stop.abort();

    expect(ASKER_GONE_NOTE).toBe('The agent stopped waiting for an answer.');
    expect(await stateOf(answer)).toEqual({ choice: 'deny', note: ASKER_GONE_NOTE });
    expect(queue.listPending()).toEqual([]);
    expect(answered).toHaveBeenCalledWith(request_id, { choice: 'deny', note: ASKER_GONE_NOTE }, { via: 'conduit', phone: null, verified: false }, expect.objectContaining({ request_id }));
    expect(queue.answer(request_id, { choice: 'once' })).toBe('not_waiting');
  });

  it('is never shown when the asker had already stopped waiting', async () => {
    const queue = new ApprovalQueue();
    const asked = vi.fn();
    queue.setNotifier({ asked, answered: vi.fn() });
    const answer = queue.ask(reveal(), AbortSignal.abort());
    expect(await stateOf(answer)).toEqual({ choice: 'deny', note: ASKER_GONE_NOTE });
    expect(asked).not.toHaveBeenCalled();
    expect(queue.listPending()).toEqual([]);
  });

  it('keeps the first answer when the asker stops waiting after it', async () => {
    const queue = new ApprovalQueue();
    const answered = vi.fn();
    queue.setNotifier({ asked: vi.fn(), answered });
    const stop = new AbortController();
    const answer = queue.ask(reveal(), stop.signal);
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    stop.abort();
    expect(await answer).toEqual({ choice: 'once' });
    expect(answered).toHaveBeenCalledTimes(1);
  });
});

describe('questions with no chat to scope an answer to', () => {
  it('offers only Once or Deny on a normal question asked with no chat', async () => {
    const queue = new ApprovalQueue();
    const answer = queue.ask(reveal({ kind: 'normal', chat_scope: false }));
    const [question] = queue.listPending();
    expect(question.choices).toEqual(['once', 'deny']);
    expect(queue.answer(question.request_id, { choice: 'asset_in_chat' })).toBe('not_offered');
    expect(await stateOf(answer)).toBe('waiting');
  });

  it('keeps Once or Deny on an always-ask question either way', () => {
    const queue = new ApprovalQueue();
    void queue.ask(reveal({ chat_scope: true }));
    void queue.ask(reveal({ chat_scope: false }));
    expect(queue.listPending().map((q) => q.choices)).toEqual([['once', 'deny'], ['once', 'deny']]);
  });
});

describe('the answer in the action log', () => {
  const ASKED = { kind: 'always_ask', about: 'reveal', mode: null } as const;
  const CONDUIT = { via: 'conduit', phone: null, verified: false } as const;

  it('is noted in the request that asked, with the question and where the answer came from', async () => {
    const queue = new ApprovalQueue();
    const asked = collectApprovals(() => queue.ask(reveal()));
    const other = collectApprovals(() => Promise.resolve('no question'));
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' }, { via: 'window', phone: null, verified: false });
    await asked.result;
    await other.result;
    expect(asked.notes).toEqual([{ kind: 'answer', choice: 'once', asked: ASKED, by: { via: 'window', phone: null, verified: false } }]);
    expect(other.notes).toEqual([]);
  });

  it('names the mode that asked and a phone that answered', async () => {
    const queue = new ApprovalQueue();
    const asked = collectApprovals(() => queue.ask(reveal({ kind: 'normal', mode: 'ask', detail: { type: 'tool_call', tool: 't', tool_class: 'act', target: null, summary: null } })));
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' }, { via: 'phone', phone: 'Pocket', verified: true });
    await asked.result;
    expect(asked.notes).toEqual([{ kind: 'answer', choice: 'once', asked: { kind: 'normal', about: 'tool_call', mode: 'ask' }, by: { via: 'phone', phone: 'Pocket', verified: true } }]);
  });

  it('notes a deny, including the ones Conduit gives itself', async () => {
    const queue = new ApprovalQueue();
    const denied = collectApprovals(() => queue.ask(reveal()));
    queue.answer(queue.listPending()[0].request_id, { choice: 'deny', note: null });
    await denied.result;
    const left = collectApprovals(() => queue.ask(reveal(), AbortSignal.abort()));
    await left.result;
    const locked = collectApprovals(() => queue.ask(reveal()));
    queue.denyFor([VAULT.id], 'locked');
    await locked.result;
    for (const n of [denied, left, locked]) expect(n.notes).toEqual([{ kind: 'answer', choice: 'deny', asked: ASKED, by: CONDUIT }]);
  });
});

describe("questions from one of Conduit's own chats", () => {
  const CHAT = { id: 'chat-1', name: 'Patch the web servers' };

  it('names the chat it was asked for, and no chat otherwise', () => {
    const queue = new ApprovalQueue();
    void queue.ask(reveal({ chat: CHAT }));
    void queue.ask(reveal());
    expect(queue.listPending().map((q) => q.chat)).toEqual([CHAT, null]);
  });

  it('names the chat whose request is being served, after an await, when the asker does not say', async () => {
    const queue = new ApprovalQueue();
    void runInChat(CHAT, async () => {
      await Promise.resolve();
      return queue.ask(reveal());
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.listPending().map((q) => q.chat)).toEqual([CHAT]);
  });

  it("denies only that chat's waiting questions when the chat ends", async () => {
    const queue = new ApprovalQueue();
    const mine = queue.ask(reveal({ chat: CHAT }));
    const served = runInChat(CHAT, () => queue.ask(reveal()));
    const other = queue.ask(reveal({ chat: { id: 'chat-2', name: 'Other' } }));
    const external = queue.ask(reveal());

    queue.denyForChat('chat-1', 'The chat ended.');

    expect(await stateOf(mine)).toEqual({ choice: 'deny', note: 'The chat ended.' });
    expect(await stateOf(served)).toEqual({ choice: 'deny', note: 'The chat ended.' });
    expect(await stateOf(other)).toBe('waiting');
    expect(await stateOf(external)).toBe('waiting');
  });
});
