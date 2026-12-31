// @vitest-environment node
// A chat that is stopped, closed or cannot open while something of it is under way, and the chat as it
// is opened again: nothing starts by itself, nothing old disturbs it, and it never looks busy for good.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, deferred, settle, world } = await import('./chat-queue-world.js');
const { CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');
const { pausedChat } = await import('../../services/chats/chat-pause.js');
const { submitOrContinue } = await import('../chats.js');
type World = ReturnType<typeof world>;

const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };
const QUESTION = { type: 'question' as const, id: 'q-1', tool: 'web_click', input: {}, kind: 'normal' as const, vault: { id: 'v-1', name: 'Work' }, detail: { type: 'tool_call' as const, tool: 'web_click', tool_class: 'act' as const, target: null, summary: null } };
const answered = (asked: Promise<unknown>) => asked.then((value) => ({ value }), (err: Error) => ({ refused: err.message }));
const goOn = (w: World, text?: string) => w.ipc.invoke('chat_continue', { chatId: CHAT, ...(text ? { text } : {}) });
const stop = (w: World) => w.ipc.invoke('chat_interrupt', { chatId: CHAT });
const fromPhone = (w: World, text: string) => submitOrContinue(w.deps, CHAT, w.host.typed(text));
const lastSaid = (w: World) => w.events().filter((e) => e.type === 'user_message').at(-1);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A saved chat, its reply over or paused by a vault lock. */
async function closedChat({ paused = false, ...options }: { paused?: boolean } & Parameters<typeof world>[0] = {}): Promise<World> {
  const w: World = world({ reopen: async () => ({ point: { conversationId: 'session-1', model: null }, saved: w.events() }), ...options });
  const claude = await w.replying();
  claude.emit({ type: 'conversation', id: 'session-1', model: null });
  if (paused) w.host.pause(CHAT, LOCK);
  else {
    claude.end();
    w.host.close(CHAT);
  }
  w.saved.sees.mockResolvedValue(true);
  return w;
}

/** Holds up reading the saved chat until told. */
function slowRead(w: World): () => void {
  const reading = deferred();
  const read = w.saved.read.getMockImplementation()!;
  w.saved.read.mockImplementation(async () => {
    const chat = await read();
    await reading.promise;
    return chat;
  });
  return reading.resolve;
}

describe('messages that come while a saved chat is read', () => {
  it('go together, in the order they came', async () => {
    const w = await closedChat();
    const read = slowRead(w);
    const both = [fromPhone(w, 'First'), fromPhone(w, 'Second')];
    await settle();
    read();
    await Promise.all(both);
    expect(w.provider().sent).toEqual(['First\n\nSecond']);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it('go with the ones before a Stop, when they came after it', async () => {
    const w = await closedChat();
    const read = slowRead(w);
    const first = fromPhone(w, 'First');
    await settle();
    await stop(w);
    const second = fromPhone(w, 'Second');
    read();
    await Promise.all([first, second]);
    await settle();
    expect(w.provider().sent).toEqual(['First\n\nSecond']);
  });
});

describe('a saved chat that cannot open', () => {
  it('gives the words it was opened with back, and holds the message that came meanwhile', async () => {
    const w = await closedChat();
    const start = deferred();
    w.opening.wait = start.promise;
    w.opening.refusal = new Error('Claude could not start.');
    const first = answered(fromPhone(w, 'First'));
    await settle();
    expect(await fromPhone(w, 'Second')).toEqual({ outcome: 'waiting' });
    start.resolve();
    expect(await first).toEqual({ refused: 'Claude could not start.' });
    expect(w.host.queue.isHeld(CHAT)).toBe(true);
    expect(await w.list()).toEqual({ held: true, messages: [['Second', 'waiting']] });
    expect(w.host.isWorking(CHAT)).toBe(false);
  });
});

describe('a message sent by itself, by a caller who sees no list', () => {
  it('is refused when the user stops it, and is not left on the list', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    const start = deferred();
    claude.startUp = start.promise;
    const sent = answered(w.host.send(CHAT, w.host.typed('From an older phone')));
    await settle();
    const stopped = stop(w);
    start.resolve();
    await stopped;
    expect(await sent).toEqual({ refused: 'The chat was stopped before the message was sent.' });
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });
});

describe('a paused chat whose opening the user stopped', () => {
  async function stoppedOpening() {
    const w = await closedChat({ paused: true });
    const start = deferred();
    w.opening.wait = start.promise;
    const opened = goOn(w);
    await settle();
    await stop(w);
    start.resolve();
    await opened;
    await settle();
    w.opening.wait = null;
    expect(w.provider().sent).toEqual([]);
    return w;
  }

  it('says so once, and its record still tells that it was paused', async () => {
    const w = await stoppedOpening();
    expect(w.events().filter((e) => e.type === 'notice' && e.text === 'Stopped')).toHaveLength(1);
    expect(pausedChat(w.events())?.lock?.vault.name).toBe('Work');
  });

  it.each([
    ['its mode is changed', (w: World) => w.ipc.invoke('chat_set_approval_mode', { chatId: CHAT, mode: 'ask' })],
    ['a rewind is looked at', (w: World) => w.host.rewindPlan(CHAT, 'm-1')],
  ])('starts nothing when it was quiet and %s', async (_what, wake) => {
    const w = await stoppedOpening();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(w.provider().suspended).toBe(1);
    await answered(wake(w));
    await settle();
    expect(w.providers).toHaveLength(3);
    expect(w.provider().sent).toEqual([]);
    expect(w.host.isWorking(CHAT)).toBe(false);
  });

  it.each([true, false])('tells its agent of the lock with the next message (gone quiet: %s)', async (quiet) => {
    const w = await stoppedOpening();
    if (quiet) await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await w.says('Next');
    await settle();
    expect(w.provider().sent).toEqual([expect.stringMatching(/^Context from Conduit: the vault "Work" was locked[^]*\n\nNext$/)]);
    expect(lastSaid(w)).toMatchObject({ text: 'Next', context: 'Conduit told the agent the vault was locked' });
    w.provider().end();
    await w.says('And the logs');
    expect(w.provider().sent[1]).toBe('And the logs');
  });
});

describe('a question asked again as a paused chat goes on', () => {
  async function asking(text?: string) {
    const answer = deferred();
    const w = await closedChat({
      askAgain: async (_chat, _provider, question, emit, stopped) => {
        await Promise.race([answer.promise, new Promise((resolve) => stopped.addEventListener('abort', resolve))]);
        if (stopped.aborted) {
          emit({ type: 'question_taken_down', id: question.id, reason: 'chat_closed' });
          return null;
        }
        return { question, result: 'allowed', message: null };
      },
    });
    await fromPhone(w, 'Click it');
    w.provider().emit(QUESTION);
    w.host.close(CHAT);
    await goOn(w, text);
    await settle();
    expect(w.host.isWorking(CHAT)).toBe(true);
    return { w, answer: answer.resolve };
  }

  it.each([undefined, 'Go on'])('goes with a Stop, which holds the words that were to go (words: %s)', async (text) => {
    const { w, answer } = await asking(text);
    await stop(w);
    answer();
    await settle();
    expect(w.provider().sent).toEqual([]);
    expect(w.host.isWorking(CHAT)).toBe(false);
    expect(w.events().filter((e) => e.type === 'notice')).toEqual([{ type: 'notice', text: 'Stopped' }]);
    expect(w.events().some((e) => e.type === 'question_taken_down')).toBe(true);
    expect(await w.list()).toEqual({ held: text !== undefined, messages: text ? [[text, 'waiting']] : [] });
    expect(pausedChat(w.events())?.questions.map((q) => q.id)).toEqual(['q-1']);
  });

  it('lets the stopped chat go quiet after a while, as any other', async () => {
    const { w } = await asking();
    // The time from its opening passes while it still asks.
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(w.provider().suspended).toBe(0);
    await stop(w);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(w.provider().suspended).toBe(1);
  });

  it('refuses a second Continue meanwhile, and leaves the first alone', async () => {
    const { w, answer } = await asking('Go on');
    expect(await answered(goOn(w, 'Again'))).toEqual({ refused: 'Answer the question in this chat first. The chat carries on once you do.' });
    answer();
    await settle();
    expect(w.provider().sent).toEqual([expect.stringMatching(/\n\nGo on$/)]);
  });
});

describe('what a closed chat still had under way, once the chat is open again', () => {
  it.each([true, false])('does not hold it, end anything in it or show its note in the raw (it was paused: %s)', async (paused) => {
    const w = await closedChat({ paused });
    const first = deferred();
    w.opening.startUp = first.promise;
    const one = answered(goOn(w, 'One'));
    await settle();
    if (paused) w.host.pause(CHAT, LOCK);
    else w.host.close(CHAT);
    const second = deferred();
    w.opening.startUp = second.promise;
    const two = answered(goOn(w, 'Two'));
    await settle();
    await w.says('Three');
    first.resolve();
    await settle();
    expect((await w.list()).held).toBe(false);
    second.resolve();
    await Promise.all([one, two]);
    await settle();
    expect(lastSaid(w)).toMatchObject({ text: expect.stringMatching(/Two$/) });
    expect(w.events().some((e) => e.type === 'user_message' && e.text.startsWith('Context from Conduit'))).toBe(false);
    w.provider().end();
    await settle();
    expect(w.provider().sent[1]).toBe('Three');
  });

  it('is unsure at once when its provider was about to get it, and stays on hold', async () => {
    const w = await closedChat();
    await goOn(w, 'Go on');
    await w.says('Before the lock');
    const start = deferred();
    w.provider().startUp = start.promise;
    w.provider().end();
    await settle();
    w.host.pause(CHAT, LOCK);
    expect(await w.list()).toEqual({ held: true, messages: [['Before the lock', 'unsure']] });
    await goOn(w, 'After');
    await settle();
    w.provider().end();
    start.resolve();
    await settle();
    expect(await w.list()).toEqual({ held: true, messages: [['Before the lock', 'unsure']] });
    expect(w.host.isWorking(CHAT)).toBe(false);
  });
});

describe('a quiet chat that cannot open', () => {
  async function opening() {
    const gate = deferred();
    const w = world({
      reopen: async () => {
        await gate.promise;
        throw new Error('Claude Code is signed out.');
      },
    });
    const claude = await w.replying();
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    claude.end();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    const first = answered(w.says('First'));
    await settle();
    return { w, first, fail: gate.resolve };
  }

  it('holds what Send now was to send, says why, and is not left working', async () => {
    const { w, fail } = await opening();
    const now = answered(w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Now' }));
    await settle();
    fail();
    expect(await now).toEqual({ value: { outcome: 'waiting' } });
    await settle();
    expect(w.host.isWorking(CHAT)).toBe(false);
    expect(await w.list()).toEqual({ held: true, messages: [['First', 'waiting'], ['Now', 'waiting']] });
    expect(w.events().at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: 'Your waiting messages were not sent. Claude Code is signed out.' });
  });

  it('holds what came after a Stop, and says why', async () => {
    const { w, fail } = await opening();
    const stopped = stop(w);
    await w.says('Second');
    fail();
    await stopped;
    await settle();
    expect(await w.list()).toEqual({ held: true, messages: [['First', 'waiting'], ['Second', 'waiting']] });
    expect(w.events().at(-1)).toMatchObject({ outcome: 'error' });
  });

  it('says nothing of it when the user stopped all there was', async () => {
    const { w, first, fail } = await opening();
    const stopped = stop(w);
    fail();
    await stopped;
    expect(await first).toEqual({ value: { outcome: 'waiting' } });
    expect(w.events().at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
  });
});

describe('a chat a vault lock pauses', () => {
  it('says so also while it goes back to an earlier message', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    const going = deferred();
    claude.rewind = () => going.promise;
    const rewound = answered(w.ipc.invoke('chat_rewind', { chatId: CHAT, messageId: 'm-1' }));
    await settle();
    w.host.pause(CHAT, LOCK);
    going.resolve();
    await rewound;
    expect(w.events().map((e) => e.type)).toEqual(['user_message', 'turn_ended', 'paused']);
  });
});

describe('Stop on a reply that failed while a handover was looked up', () => {
  it('is told as stopped, with no error', async () => {
    const w = world();
    const claude = await w.replying();
    await w.says('Skip web-02');
    claude.beginHandover();
    claude.end({ type: 'turn_ended', outcome: 'error', message: 'Codex could not finish' });
    await stop(w);
    expect(w.events().slice(1)).toEqual([{ type: 'turn_ended', outcome: 'done' }, { type: 'notice', text: 'Stopped' }]);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure']] });
  });
});

describe('a message the agent takes although Stop came first', () => {
  it('starts a reply that is told as stopped, also when it fails before the Stop reaches it', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    const [start, settles] = [deferred(), deferred()];
    Object.assign(claude, { startUp: start.promise, settles: settles.promise, ignoresStop: true });
    const sent = w.says('Too late');
    await settle();
    const stopped = stop(w);
    start.resolve();
    await settle();
    claude.end({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish' });
    settles.resolve();
    await Promise.all([sent, stopped]);
    expect(w.events().slice(3)).toEqual([{ type: 'turn_ended', outcome: 'done' }, { type: 'notice', text: 'Stopped' }]);
  });
});

describe('a message that fails after the one before it was stopped', () => {
  it('is told with its reason, not as stopped', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    const start = deferred();
    claude.startUp = start.promise;
    claude.refusal = new Error('Codex is signed out.');
    const first = answered(w.says('First'));
    await settle();
    const stopped = stop(w);
    await w.says('Second');
    start.resolve();
    await Promise.all([first, stopped]);
    await settle();
    expect(w.events().slice(2)).toEqual([{ type: 'turn_ended', outcome: 'error', message: 'Your waiting messages were not sent. Codex is signed out.' }]);
    expect(await w.list()).toEqual({ held: true, messages: [['First', 'waiting'], ['Second', 'waiting']] });
  });
});

describe('a move to another point of a chat that a lock closed and the user opened again meanwhile', () => {
  /** Rewinds or switches back; the chat closes, opens again with "After", and then the move ends. */
  async function movedLate(options: Parameters<typeof closedChat>[0], move: 'rewind' | 'switchBack', whenOpening: (w: World) => void = () => {}) {
    const w: World = world(options);
    const claude = await w.replying();
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    await w.says('Maybe read');
    claude.beginHandover()!.unsure();
    claude.end();
    await settle();
    if (move === 'switchBack') {
      await w.host.rewind(CHAT, 'm-1', { closeSessions: false });
      claude.emit({ type: 'conversation', id: 'session-2', model: null });
    }
    const moving = deferred();
    claude[move] = () => moving.promise;
    const part = w.events().find((e) => e.type === 'rewound');
    const moved = answered(move === 'rewind' ? w.ipc.invoke('chat_rewind', { chatId: CHAT, messageId: 'm-1', closeSessions: true }) : w.host.switchBack(CHAT, part?.type === 'rewound' ? part.id : ''));
    await settle();
    w.saved.sees.mockResolvedValue(true);
    w.host.pause(CHAT, LOCK);
    whenOpening(w);
    const opened = answered(goOn(w, 'After'));
    await settle();
    moving.resolve();
    return { w, answer: await moved, opened };
  }

  it.each(['rewind', 'switchBack'] as const)('sends nothing in it ahead of its opening, and is told that it did not happen: %s', async (move) => {
    const look = deferred();
    const { w, answer, opened } = await movedLate({}, move, (o) => {
      o.opening.holds = async () => {
        await look.promise;
        return false;
      };
    });
    await settle();
    expect(answer).toEqual({ refused: 'This chat was closed.' });
    expect(w.provider().sent).toEqual([]);
    look.resolve();
    await opened;
    await settle();
    expect(w.provider().sent).toEqual([expect.stringMatching(/^Context from Conduit: the vault "Work" was locked[^]*\n\nAfter$/)]);
  });

  it('closes no session of it, and does not make it tell its memories again', async () => {
    const memories = vi.fn(() => ({ vaults: [], count: 0, leftOut: 0, locked: 0, unreadable: 0 }));
    const closeSessions = vi.fn(async () => {});
    const { w, opened } = await movedLate({ memories, closeSessions }, 'rewind');
    await opened;
    await settle();
    w.provider().end();
    const loaded = memories.mock.calls.length;
    await w.says('Next');
    expect(memories).toHaveBeenCalledTimes(loaded);
    expect(closeSessions).not.toHaveBeenCalled();
  });
});

describe('Send now while a paused chat still opens', () => {
  it('goes with what the agent is told, and says nothing of a Stop', async () => {
    const w = await closedChat();
    await goOn(w, 'Click it');
    await w.says('Maybe read');
    w.provider().beginHandover();
    w.host.pause(CHAT, LOCK);
    const look = deferred();
    w.opening.holds = async () => {
      await look.promise;
      return false;
    };
    const opened = goOn(w);
    await settle();
    const now = w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Now' });
    await settle();
    look.resolve();
    await Promise.all([opened, now]);
    await settle();
    expect(w.events().filter((e) => e.type === 'notice')).toEqual([]);
    expect(w.provider().sent).toEqual([expect.stringMatching(/was locked[^]*\n\nNow$/)]);
  });
});

describe('a chat locked while its quiet record is read, and opened again before that is through', () => {
  it('takes a message as any chat that opens, and sends all there is in order', async () => {
    const gate = deferred();
    const w: World = world({
      reopen: async () => {
        await gate.promise;
        return { point: { conversationId: 'session-1', model: null }, saved: w.events() };
      },
    });
    const claude = await w.replying();
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    claude.end();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    w.saved.sees.mockResolvedValue(true);
    const before = answered(w.says('Before'));
    await settle();
    w.host.pause(CHAT, LOCK);
    const start = deferred();
    w.opening.wait = start.promise;
    const opened = goOn(w, 'Go on');
    await settle();
    expect(await fromPhone(w, 'Also this')).toEqual({ outcome: 'waiting' });
    gate.resolve();
    expect(await before).toEqual({ value: { outcome: 'waiting' } });
    start.resolve();
    await opened;
    await settle();
    expect(w.provider().sent).toEqual([expect.stringMatching(/\n\nBefore\n\nGo on\n\nAlso this$/)]);
  });
});
