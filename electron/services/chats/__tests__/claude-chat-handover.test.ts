// @vitest-environment node
// The races around a message handed to Claude Code mid-reply that no recording shows: answers that do
// not come, a Claude Code without the needed parts, and a Stop at each moment.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookCallback, SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat, type ClaudeChatDeps } from '../claude-chat.js';
import { CLAUDE_ANSWER_LIMIT_MS, CLAUDE_CLOSE_LIMIT_MS, CLAUDE_START_LIMIT_MS, CLAUDE_STOP_LIMIT_MS } from '../claude-handover.js';
import type { ChatEvent } from '../chat-events.js';
import type { Handover } from '../provider-chat.js';
import { fakeQuery, settle } from './claude-chat-fake.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';

const WAITING = 'b7a1c1de-3c55-4a0e-9f0e-2d6c1f0a9b11';
const ABLE = ['interrupt_receipt_v1', 'msg_lifecycle_v1', 'interrupt_cancel_queued_v1'];
const DONE = 'turn_ended done running=false';

afterEach(() => vi.useRealTimers());

function world() {
  const fake = fakeQuery({}, [{ value: 'haiku', displayName: 'Haiku', description: '' }, { value: 'opus', displayName: 'Opus', description: '' }]);
  const said: string[] = [];
  /** What Claude Code saved of the session. */
  const saved = { ids: ['earlier'] as string[], unreadable: false, reading: null as Promise<void> | null };
  let asked = 0;
  let install: Promise<void> | null = null;
  const beginHandover = (): Handover => {
    asked += 1;
    return { id: WAITING, text: 'Skip web-02', read: () => said.push('read'), notRead: () => said.push('notRead'), unsure: () => said.push('unsure') };
  };
  const deps: ClaudeChatDeps = {
    query: fake.query as ClaudeChatDeps['query'],
    findInstall: async () => {
      await install;
      return { path: '/usr/local/bin/claude', env: {}, chatStart: { allowed: true as const } };
    },
    conduitServer: (tokenEnv) => ({ type: 'stdio', command: 'node', args: [], env: { ...tokenEnv } }),
    tokens: { forNewAgent: () => ({ env: { CONDUIT_AGENT_TOKEN: 't' }, release: () => {} }) },
    workDir: '/data/chats/c1',
    sessions: {
      fork: async () => ({ sessionId: 'unused' }),
      messages: async () => {
        await saved.reading;
        if (saved.unreadable) throw new Error('EACCES');
        return saved.ids.map((uuid) => ({ type: 'user', uuid, session_id: 's-1' }) as SessionMessage);
      },
    },
    instructions: '',
    chatId: 'chat-1',
    beginHandover,
    toolApproval: (token, chat) =>
      new ChatToolApproval({
        chat,
        agentName: 'Claude',
        describe: () => ({ kind: 'refused', message: 'no' }),
        asksItself: () => false,
        queue: new ApprovalQueue(),
        passes: new ToolCallPasses().register(token, chat),
        rules: new ChatApprovals(),
      }),
  };
  const events: ChatEvent[] = [];
  const chat: ClaudeChat = new ClaudeChat(deps, (e) => {
    events.push(e);
    if (e.type === 'turn_ended') said.push(`turn_ended ${e.outcome} running=${chat.running}`);
    if (e.type === 'ended') said.push('ended');
  });
  const frame = (state: string, id = WAITING) => fake.emit({ type: 'command_lifecycle', command_uuid: id, state, session_id: 's-1' });
  const init = (capabilities: string[] | undefined = ABLE) => fake.emit({ type: 'system', subtype: 'init', tools: [], capabilities, session_id: 's-1' });
  const result = (over: Record<string, unknown> = {}) => fake.emit({ type: 'result', subtype: 'success', is_error: false, session_id: 's-1', ...over });
  /** A batch of tool calls ended: settles when Claude Code may go on. */
  const batchEnds = (signal = new AbortController().signal) => {
    const hooks = fake.calls.at(-1)!.options.hooks as { PostToolBatch: Array<{ hooks: HookCallback[] }> };
    return hooks.PostToolBatch[0].hooks[0]({} as never, undefined, { signal });
  };
  /** A chat with a reply running that was handed the waiting message, which Claude Code has queued. */
  const handedOver = async () => {
    await chat.send('Check the backups');
    init();
    await settle();
    const hook = batchEnds();
    await settle();
    frame('queued');
    await hook;
  };
  const promptOf = async (n = 0) => (await fake.promptIds())[n];
  return { chat, fake, said, saved, events, frame, init, result, batchEnds, handedOver, promptOf, asked: () => asked, installAfter: (p: Promise<void>) => (install = p) };
}

function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { passed, open };
}

describe('handing a message over', () => {
  it.each([
    ['msg_lifecycle_v1', ABLE.filter((c) => c !== 'msg_lifecycle_v1')],
    ['interrupt_cancel_queued_v1', ABLE.filter((c) => c !== 'interrupt_cancel_queued_v1')],
    ['any capability', undefined],
  ])('never happens in a Claude Code without %s', async (_what, capabilities) => {
    const w = world();
    await w.chat.send('Check the backups');
    w.fake.emit({ type: 'system', subtype: 'init', capabilities, session_id: 's-1' });
    await settle();
    await w.batchEnds();
    expect(w.asked()).toBe(0);
    expect(await w.fake.prompts()).toEqual(['Check the backups']);
  });

  it('keeps Claude Code from asking the model until it has the message', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    let wentOn = false;
    const hook = w.batchEnds().then(() => (wentOn = true));
    await settle();
    expect(await w.fake.prompts()).toEqual(['Check the backups', 'Skip web-02']);
    expect(wentOn).toBe(false);
    w.frame('queued', await w.promptOf());
    w.frame('started', await w.promptOf());
    await settle();
    expect(wentOn).toBe(false);
    w.frame('queued');
    await settle();
    expect(wentOn).toBe(true);
    await hook;
    expect(w.said).toEqual([]);
  });

  it('lets a stopped reply go on at once', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    const gone = new AbortController();
    let wentOn = false;
    void w.batchEnds(gone.signal).then(() => (wentOn = true));
    gone.abort();
    await settle();
    expect(wentOn).toBe(true);
  });

  it('lets the reply go on when Claude Code does not say it has the message in time', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    vi.useFakeTimers();
    const hook = w.batchEnds();
    await vi.advanceTimersByTimeAsync(CLAUDE_ANSWER_LIMIT_MS);
    await hook;
    expect(w.said).toEqual([]);
  });
});

describe('a handed over message as the reply ends', () => {
  it('is read when only the result names it', async () => {
    const w = world();
    await w.handedOver();
    w.result({ user_message_uuids: [await w.promptOf(), WAITING] });
    await settle();
    expect(w.said).toEqual(['read', DONE]);
  });

  it.each([
    ['not read when Claude Code gives it back', [], 'notRead'],
    ['read when Claude Code gives it back but its session holds it', [WAITING], 'read'],
  ])('is %s', async (_what, ids, outcome) => {
    const w = world();
    await w.handedOver();
    w.saved.ids = ids;
    w.fake.onCancel = async (id) => id === WAITING;
    w.result();
    await settle();
    expect(w.said).toEqual([outcome, DONE]);
    expect(w.fake.closed).toBe(0);
  });

  it('is not read when Claude Code drops it before the turn it was to have', async () => {
    const w = world();
    await w.handedOver();
    w.result();
    await settle();
    expect(w.said).toEqual([]);
    expect(w.chat.running).toBe(true);
    w.frame('cancelled');
    await settle();
    expect(w.said).toEqual(['notRead', DONE]);
  });

  it.each([
    ['cannot be taken back after an error', async () => false, { subtype: 'error_during_execution', is_error: true, errors: ['Overloaded'] }, 'turn_ended error running=false'],
    ['gets no answer about it', async () => Promise.reject(new Error('unknown request')), {}, DONE],
  ])('is unsure, and Claude Code starts anew on the same conversation, when it %s', async (_what, onCancel, result, end) => {
    const w = world();
    await w.handedOver();
    w.fake.onCancel = onCancel;
    w.result(result);
    await settle();
    expect(w.said).toEqual(['unsure', end]);
    expect(w.fake.closed).toBe(1);
    await w.chat.send('Go on');
    expect(w.fake.calls[1].options).toMatchObject({ resume: 's-1' });
  });

  it.each([
    ['read when the saved session holds it', [WAITING], 'read'],
    ['unsure when it does not', [], 'unsure'],
  ])('is, once the process ended, %s', async (_what, ids, outcome) => {
    const w = world();
    await w.handedOver();
    w.saved.ids = ids;
    w.fake.finish();
    await settle();
    expect(w.said).toEqual([outcome, 'ended']);
  });
});

it('a handed over message is unsure once the process ended and its saved session cannot be read', async () => {
  const w = world();
  await w.handedOver();
  w.saved.unreadable = true;
  w.fake.finish();
  await settle();
  expect(w.said).toEqual(['unsure', 'ended']);
});

describe('Stop', () => {
  it('takes the message back by itself when it is still queued after the Stop', async () => {
    const w = world();
    await w.handedOver();
    const takenBack: string[] = [];
    w.fake.onInterrupt = async () => ({ still_queued: [WAITING] });
    w.fake.onCancel = async (id) => takenBack.push(id) === 1;
    await w.chat.interrupt();
    expect(takenBack).toEqual([WAITING]);
    w.result({ subtype: 'error_during_execution', is_error: true, errors: [] });
    await settle();
    expect(w.said).toEqual(['notRead', 'turn_ended error running=false']);
    expect(w.fake.closed).toBe(0);
  });

  it('takes back what Claude Code has queued, and the reply ends with it not read', async () => {
    const w = world();
    await w.handedOver();
    w.fake.onInterrupt = async (options) => (options?.cancelQueued ? { still_queued: [], cancelled: [WAITING] } : { still_queued: [WAITING] });
    await w.chat.interrupt();
    w.result({ subtype: 'error_during_execution', is_error: true, errors: [] });
    await settle();
    expect(w.said).toEqual(['notRead', 'turn_ended error running=false']);
    expect(w.fake.closed).toBe(0);
  });

  it.each([
    ['still has the message queued', async () => ({ still_queued: [WAITING] })],
    ['refuses', async () => Promise.reject(new Error('no'))],
  ])('ends the Claude process when Claude Code %s, and the next message resumes the conversation', async (_what, onInterrupt) => {
    const w = world();
    await w.handedOver();
    w.fake.onInterrupt = onInterrupt;
    await w.chat.interrupt();
    expect(w.said).toEqual(['unsure', DONE]);
    expect(w.fake.closed).toBe(1);
    await w.chat.send('Go on');
    expect(w.fake.calls[1].options).toMatchObject({ resume: 's-1' });
    expect(w.events.some((e) => e.type === 'ended')).toBe(false);
  });

  it('ends the Claude process when Claude Code does not answer', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    w.fake.onInterrupt = () => new Promise(() => {});
    vi.useFakeTimers();
    const stopped = w.chat.interrupt();
    await vi.advanceTimersByTimeAsync(CLAUDE_ANSWER_LIMIT_MS);
    await stopped;
    expect(w.said).toEqual([DONE]);
    expect(w.fake.closed).toBe(1);
  });

  it('stops a message Claude Code had not started on, whose turn never comes, and starts a new conversation when none was saved', async () => {
    const w = world();
    w.saved.ids = [];
    await w.chat.send('Check the backups');
    const prompt = await w.promptOf();
    w.frame('queued', prompt);
    await settle();
    w.fake.onInterrupt = async () => ({ still_queued: [], cancelled: [prompt] });
    await w.chat.interrupt();
    expect(w.said).toEqual([DONE]);
    await w.chat.send('Go on');
    expect(w.fake.calls[1].options).not.toHaveProperty('resume');
  });

  it('never reaches Claude Code ahead of the message it stops', async () => {
    const w = world();
    const reader = gate();
    w.fake.takesIn = reader.passed;
    await w.chat.send('Check the backups');
    const stopping = w.chat.interrupt();
    await settle();
    expect(w.fake.interrupted).toBe(0);
    reader.open();
    await stopping;
    expect(w.fake.interrupted).toBe(1);
  });

  it('ends a reply whose handed over message was to run as its own turn', async () => {
    const w = world();
    await w.handedOver();
    w.result();
    await settle();
    expect(w.chat.running).toBe(true);
    w.fake.onInterrupt = async () => ({ still_queued: [], cancelled: [WAITING] });
    await w.chat.interrupt();
    expect(w.said).toEqual(['notRead', DONE]);
  });

  it('never lets a message it can no longer take back run on', async () => {
    const w = world();
    await w.handedOver();
    w.fake.onInterrupt = async () => ({ still_queued: [], cancelled: [] });
    await w.chat.interrupt();
    w.result({ subtype: 'error_during_execution', is_error: true, errors: [] });
    await settle();
    expect(w.said).toEqual(['unsure', 'turn_ended error running=false']);
    expect(w.fake.closed).toBe(1);
  });

  it('while the reply ends keeps its message from running as its own turn', async () => {
    const w = world();
    await w.handedOver();
    const answer = gate();
    w.fake.onCancel = async () => answer.passed.then(() => false);
    w.fake.onInterrupt = async () => ({ still_queued: [], cancelled: [] });
    w.result();
    await settle();
    const stopping = w.chat.interrupt();
    await settle();
    answer.open();
    await stopping;
    await settle();
    expect(w.said).toEqual(['unsure', DONE]);
    expect(w.chat.running).toBe(false);
  });

  it('does not touch the next reply when its own ended before Claude Code answered', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    const answer = gate();
    w.fake.onInterrupt = () => answer.passed.then(() => Promise.reject(new Error('late')));
    const stopping = w.chat.interrupt();
    await settle();
    w.result();
    await settle();
    await w.chat.send('Go on');
    answer.open();
    await stopping;
    expect(w.chat.running).toBe(true);
    expect(w.fake.closed).toBe(0);
  });
});

describe('a message stopped on its way', () => {
  it('is not sent when the user stops while Claude Code starts', async () => {
    const w = world();
    const start = gate();
    w.installAfter(start.passed);
    const stop = new AbortController();
    const sending = w.chat.send('Check the backups', 'Check the backups', stop.signal);
    stop.abort(new Error('stopped'));
    start.open();
    await expect(sending).rejects.toThrow('stopped');
    expect(w.chat.running).toBe(false);
    expect(await w.fake.prompts()).toEqual([]);
    expect(w.events.some((e) => e.type === 'user_message')).toBe(false);
  });

  it('is not sent when the user stops while Claude Code takes a model change', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    await w.chat.setModel('opus');
    w.result();
    await settle();
    const stop = new AbortController();
    const sending = w.chat.send('Go on', 'Go on', stop.signal);
    await Promise.resolve();
    stop.abort(new Error('stopped'));
    await expect(sending).rejects.toThrow('stopped');
    expect(w.chat.running).toBe(false);
    expect(await w.fake.prompts()).toEqual(['Check the backups']);
    await w.chat.send('Go on');
    expect(await w.fake.prompts()).toEqual(['Check the backups', 'Go on']);
  });
});

describe('a Claude Code that does not say what it does', () => {
  const never = () => new Promise<never>(() => {});

  /** The reply ended, and its handed over message is to run as a turn of its own; the clock is the test's. */
  async function toRunByItself() {
    const w = world();
    await w.handedOver();
    vi.useFakeTimers();
    w.result();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.said).toEqual([]);
    expect(w.chat.running).toBe(true);
    return w;
  }

  it('is given up when it never starts the turn of a handed over message, and the next message resumes the conversation', async () => {
    const w = await toRunByItself();
    await vi.advanceTimersByTimeAsync(CLAUDE_START_LIMIT_MS - 1);
    expect(w.said).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.said).toEqual(['unsure', DONE]);
    expect(w.fake.closed).toBe(1);
    await w.chat.send('Go on');
    expect(w.fake.calls[1].options).toMatchObject({ resume: 's-1' });
  });

  it('may take as long as it likes over a turn it started', async () => {
    const w = await toRunByItself();
    await vi.advanceTimersByTimeAsync(CLAUDE_START_LIMIT_MS - 1);
    w.frame('started');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.said).toEqual(['read']);
    expect(w.chat.running).toBe(true);
    expect(w.fake.closed).toBe(0);
    w.result();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.said).toEqual(['read', DONE]);
  });

  it.each([
    ['read when the session holds the message', [WAITING], ['read', DONE], 0],
    ['given up when it does not', [], ['unsure', DONE], 1],
  ])('that ends the turn without having started it is %s', async (_what, ids, said, closed) => {
    const w = await toRunByItself();
    w.saved.ids = ids;
    w.result();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.said).toEqual(said);
    expect(w.fake.closed).toBe(closed);
  });

  it('is ended at once by a Stop whose answer does not say the message was taken back', async () => {
    const w = await toRunByItself();
    w.fake.onInterrupt = async () => ({ still_queued: [], cancelled: [] });
    await w.chat.interrupt();
    expect(w.said).toEqual(['unsure', DONE]);
    expect(w.fake.closed).toBe(1);
  });

  it.each([
    ['confirms the Stop but never ends the reply', async () => ({ still_queued: [], cancelled: [] }), async () => false],
    ['answers nothing', never, never],
    ['answers the Stop but not the taking back', async () => ({ still_queued: [] }), never],
  ])('leaves the chat free within the limit of a Stop when it %s', async (_what, onInterrupt, onCancel) => {
    const w = world();
    await w.handedOver();
    w.fake.onInterrupt = onInterrupt;
    w.fake.onCancel = onCancel;
    vi.useFakeTimers();
    const stopping = w.chat.interrupt();
    await vi.advanceTimersByTimeAsync(CLAUDE_STOP_LIMIT_MS);
    await stopping;
    expect(w.said).toEqual(['unsure', DONE]);
    expect(w.fake.closed).toBe(1);
  });

  it('leaves the chat free within the limit of a Stop when it does not even take messages in', async () => {
    const w = world();
    w.fake.takesIn = never();
    await w.chat.send('Check the backups');
    vi.useFakeTimers();
    const stopping = w.chat.interrupt();
    await vi.advanceTimersByTimeAsync(CLAUDE_STOP_LIMIT_MS);
    await stopping;
    expect(w.said).toEqual([DONE]);
    expect(w.fake.closed).toBe(1);
  });

  it('leaves the next reply alone once a stopped one ended', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    vi.useFakeTimers();
    await w.chat.interrupt();
    w.result({ subtype: 'error_during_execution', is_error: true, errors: [] });
    await vi.advanceTimersByTimeAsync(0);
    await w.chat.send('Go on');
    await vi.advanceTimersByTimeAsync(CLAUDE_STOP_LIMIT_MS * 2);
    expect(w.chat.running).toBe(true);
    expect(w.fake.closed).toBe(0);
  });

  it.each([
    ['its process does not end', (w: ReturnType<typeof world>) => void (w.fake.endsOnClose = false)],
    ['its saved session cannot be read in time', (w: ReturnType<typeof world>) => void (w.saved.reading = never())],
  ])('leaves the chat free when %s', async (_what, breaks) => {
    const w = world();
    await w.handedOver();
    breaks(w);
    w.fake.onInterrupt = async () => Promise.reject(new Error('no'));
    vi.useFakeTimers();
    void w.chat.interrupt();
    await vi.advanceTimersByTimeAsync(CLAUDE_CLOSE_LIMIT_MS);
    expect(w.said).toEqual(['unsure', DONE]);
  });

  it.each([
    ['start', async (w: ReturnType<typeof world>) => void w.installAfter(never())],
    ['take a model change', async (w: ReturnType<typeof world>) => {
      await w.chat.send('Check the backups');
      w.init();
      await settle();
      await w.chat.setModel('opus');
      w.result();
      await settle();
      w.fake.takesModel = never();
    }],
  ])('lets go of a message the user stops while it does not %s', async (_what, before) => {
    const w = world();
    await before(w);
    const stop = new AbortController();
    const sending = w.chat.send('Go on', 'Go on', stop.signal);
    await settle();
    stop.abort(new Error('stopped'));
    await expect(sending).rejects.toThrow('stopped');
    expect(w.chat.running).toBe(false);
  });

  it('is replaced when the user stops a message while it does not take a model change, so the next one goes', async () => {
    const w = world();
    await w.chat.send('Check the backups');
    w.init();
    await settle();
    await w.chat.setModel('opus');
    w.result();
    await settle();
    w.fake.takesModel = never();
    const stop = new AbortController();
    const sending = w.chat.send('Go on', 'Go on', stop.signal);
    await settle();
    stop.abort(new Error('stopped'));
    await expect(sending).rejects.toThrow('stopped');
    await w.chat.send('Go on');
    expect(w.fake.calls[1].options).toMatchObject({ resume: 's-1', model: 'opus' });
    expect(await w.fake.prompts()).toEqual(['Go on']);
  });
});
