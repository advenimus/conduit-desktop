// @vitest-environment node
// What a recording cannot show: Codex's answers and notifications in an order the test picks, on a
// stand-in for the app-server link.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../../chats/chat-events.js';
import type { CodexAppServer, ThreadListener } from '../codex-app-server.js';
import { CodexChat } from '../codex-chats.js';
import { CodexRefusal, CodexRpcError } from '../codex-rpc.js';
import { waitingMessage } from './waiting-message.js';

const TURN = 'turn-1';
const settle = () => new Promise((resolve) => setImmediate(resolve));
afterEach(() => vi.useRealTimers());
const stopClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

interface Answer {
  resolve(value?: unknown): void;
  reject(err: Error): void;
}

function world(history: () => Promise<boolean> = async () => false) {
  /** Each request to Codex, in order, with the way to answer it. */
  const asked: Array<Answer & { method: string }> = [];
  /** The turns left to the app-server to stop. */
  const left: Array<{ turnId: string | null; keep: unknown }> = [];
  let listener!: ThreadListener;
  let listening = true;
  const ask = (method: string) => () => new Promise((resolve, reject) => asked.push({ method, resolve, reject }));
  const server = {
    listen: (_threadId: string, l: ThreadListener) => {
      listener = l;
      return () => {
        listening = false;
      };
    },
    startTurn: ask('start'),
    steerTurn: ask('steer'),
    interruptTurn: ask('interrupt'),
    leaveTurn: (_threadId: string, turnId: string | null, keep: unknown) => left.push({ turnId, keep }),
  } as unknown as CodexAppServer;
  /** What the chat said and what became of the waiting message, in one order. */
  const log: string[] = [];
  const events: ChatEvent[] = [];
  const waiting = waitingMessage(events, (outcome) => log.push(outcome));
  const show = (e: ChatEvent) => {
    events.push(e);
    log.push(e.type);
  };
  const looked: string[] = [];
  const chat = new CodexChat(server, 'thread-1', show, (how) => log.push(how), null, {
    beginHandover: waiting.beginHandover,
    holdsMessage: (id) => {
      looked.push(id);
      return history();
    },
  }, 'turn-0');
  const says = (method: string, params: Record<string, unknown>) => listening && listener.notification(method, { threadId: 'thread-1', ...params });
  return {
    chat, log, events, waiting, looked, left,
    methods: () => asked.map((a) => a.method),
    answer: (method: string) => asked.find((a) => a.method === method)!,
    asks: (method: string, params: Record<string, unknown>) => listener.serverRequest(method, params, 0),
    toolStarts: (id = 'call-1') => says('item/started', { item: { type: 'mcpToolCall', id, tool: 'entry_info', arguments: {} } }),
    toolEnds: (id = 'call-1') => says('item/completed', { item: { type: 'mcpToolCall', id, tool: 'entry_info', status: 'completed' } }),
    writes: (method: 'item/started' | 'item/completed') => says(method, { item: { type: 'agentMessage', id: 'msg-1', text: '' } }),
    delta: (text: string) => says('item/agentMessage/delta', { delta: text }),
    names: (clientId: string) => says('item/started', { item: { type: 'userMessage', id: 'u-2', clientId } }),
    ends: (status = 'completed', id = TURN) => says('turn/completed', { turn: { id, status } }),
    dies: () => listener.exit(),
    async replying() {
      const sent = chat.send('Look at web-01');
      this.answer('start').resolve(TURN);
      await sent;
      log.length = 0;
    },
  };
}

/** A reply that runs, with a message steered into it. */
async function steered(history?: () => Promise<boolean>) {
  const w = world(history);
  await w.replying();
  w.waiting.add('Skip web-02');
  w.toolStarts();
  w.toolEnds();
  w.log.length = 0;
  return w;
}

describe('a message steered into a Codex reply', () => {
  it('is given back ahead of the end of a stopped reply, whether or not Codex answered the steer', async () => {
    const w = await steered();
    w.ends('interrupted');
    expect(w.log).toEqual(['notRead', 'turn_ended']);
    expect(w.looked).toEqual([]);
  });

  it('is given back when Codex refuses it, also when the end of the reply came first', async () => {
    const running = await steered();
    running.answer('steer').reject(new CodexRefusal('expected active turn id `turn-1` but found `turn-2`'));
    await settle();
    expect(running.log).toEqual(['notRead']);

    const over = await steered();
    over.ends();
    expect(over.log).toEqual(['turn_ended']);
    over.answer('steer').reject(new CodexRefusal('no active turn to steer'));
    await settle();
    expect(over.log).toEqual(['turn_ended', 'notRead']);
    expect(over.looked).toEqual([]);
  });

  it('is looked up in the thread when its reply ends well without naming it: read when it is there, else unsure', async () => {
    const there = await steered(async () => true);
    there.answer('steer').resolve();
    there.ends();
    await settle();
    expect(there.looked).toEqual([there.waiting.id]);
    expect(there.log).toEqual(['turn_ended', 'read']);

    const missing = await steered(async () => false);
    missing.answer('steer').resolve();
    missing.ends('failed');
    await settle();
    expect(missing.log).toEqual(['turn_ended', 'unsure']);

    const unknown = await steered(async () => Promise.reject(new CodexRpcError('Codex stopped')));
    unknown.answer('steer').reject(new CodexRpcError('Codex did not answer "turn/steer" in time'));
    unknown.ends();
    await settle();
    expect(unknown.log).toEqual(['turn_ended', 'unsure']);
  });

  it('is looked up before the chat says it ended when Codex stopped with it: read when it is there, else unsure', async () => {
    for (const [history, outcome] of [
      [async () => true, 'read'],
      [async () => false, 'unsure'],
      [async () => Promise.reject(new Error('Codex is not installed on this computer.')), 'unsure'],
    ] as const) {
      const w = await steered(history);
      w.answer('steer').reject(new CodexRpcError('Codex stopped'));
      w.dies();
      expect(w.log).toEqual([]);
      expect(w.chat.running).toBe(true);
      await settle();
      expect(w.log).toEqual([outcome, 'ended', 'closed']);
      expect(w.chat.running).toBe(false);
    }
  });

  it('is unsure at once when the user stops or closes the chat while it is looked up', async () => {
    const stopped = await steered(() => new Promise(() => {}));
    stopped.dies();
    await stopped.chat.interrupt();
    await settle();
    expect(stopped.log).toEqual(['unsure', 'ended', 'closed']);
    expect(stopped.methods()).not.toContain('interrupt');

    const closed = await steered(() => new Promise(() => {}));
    closed.dies();
    closed.chat.close();
    await settle();
    expect(closed.log).toEqual(['unsure', 'closed']);
  });

  it('is settled when the chat closes with it', async () => {
    const w = await steered();
    w.chat.close();
    expect(w.log).toEqual(['unsure', 'closed']);
  });

  it('goes only once no other tool call runs and the agent writes nothing, so nothing is cut off', async () => {
    const w = world();
    await w.replying();
    w.waiting.add('Skip web-02');
    w.toolStarts('call-1');
    w.toolStarts('call-2');
    w.toolEnds('call-1');
    expect(w.methods()).toEqual(['start']);
    w.writes('item/started');
    w.toolEnds('call-2');
    expect(w.methods()).toEqual(['start']);
    w.writes('item/completed');
    expect(w.methods()).toEqual(['start']);
    w.toolStarts('call-3');
    w.toolEnds('call-3');
    expect(w.methods()).toEqual(['start', 'steer']);
  });
});

describe('sending to a Codex chat', () => {
  it('shows the message only once Codex started its turn, ahead of what Codex said meanwhile', async () => {
    const w = world();
    const sent = w.chat.send('Look at web-01');
    w.toolStarts();
    const answer = w.asks('item/fileChange/requestApproval', {});
    w.delta('Done.');
    w.ends();
    expect(w.log).toEqual([]);
    expect(w.chat.running).toBe(true);
    w.answer('start').resolve(TURN);
    await sent;
    expect(await answer).toEqual({ result: { decision: 'decline' } });
    expect(w.log).toEqual(['user_message', 'tool_call', 'notice', 'text_delta', 'turn_ended']);
    expect(w.chat.running).toBe(false);
  });

  it('refuses a message Codex started no turn for, with the reason, and shows nothing of it', async () => {
    const w = world();
    const sent = w.chat.send('Look at web-01');
    w.answer('start').reject(new CodexRefusal('unknown model'));
    await expect(sent).rejects.toThrow('Codex could not start this reply\n\nDetails: unknown model');
    expect(w.log).toEqual([]);
    expect(w.chat.running).toBe(false);
  });

  it('refuses a message that was stopped before Codex got it', async () => {
    const w = world();
    const stop = new AbortController();
    stop.abort();
    await expect(w.chat.send('Look at web-01', 'Look at web-01', stop.signal)).rejects.toThrow();
    expect(w.methods()).toEqual([]);
    expect(w.chat.running).toBe(false);
  });

  it('is free again once it was told that the reply ended', async () => {
    const w = world();
    await w.replying();
    w.ends();
    expect(w.chat.running).toBe(false);
    void w.chat.send('And web-02');
    expect(w.methods()).toEqual(['start', 'start']);
  });

  it('refuses the message, and says it ended once, when Codex stops before it started the turn', async () => {
    const w = world();
    const sent = w.chat.send('Look at web-01');
    w.delta('lost');
    w.answer('start').reject(new CodexRpcError('Codex stopped'));
    w.dies();
    await expect(sent).rejects.toThrow('Codex could not start this reply');
    expect(w.log).toEqual(['ended', 'closed']);
  });
});

describe('stopping a Codex reply', () => {
  it('settles once the reply ended, and leaves nothing behind', async () => {
    stopClock();
    const w = world();
    await w.replying();
    const stopped = w.chat.interrupt();
    w.answer('interrupt').resolve();
    w.ends('interrupted');
    await stopped;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.log).toEqual(['turn_ended']);
    expect(w.left).toEqual([]);
    expect(w.chat.lost).toBe(false);
  });

  it.each<[string, (interrupt: Answer) => void]>([
    ['Codex does not answer', () => {}],
    ['Codex confirms it but never says that the reply ended', (interrupt) => interrupt.resolve()],
    ['Codex refuses it', (interrupt) => interrupt.reject(new CodexRefusal('failed to interrupt turn'))],
  ])('ends the reply after 4 seconds when %s: nothing of it reaches the chat any more', async (_why, codex) => {
    stopClock();
    const w = world();
    await w.replying();
    const stopped = w.chat.interrupt();
    codex(w.answer('interrupt'));
    await vi.advanceTimersByTimeAsync(3999);
    expect(w.log).toEqual([]);
    expect(w.chat.running).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await stopped;
    expect(w.log).toEqual(['lost', 'turn_ended']);
    expect(w.chat.running).toBe(false);
    expect(w.chat.lost).toBe(true);
    expect(w.left).toEqual([{ turnId: TURN, keep: 'all' }]);
    w.delta('still here');
    w.ends();
    await expect(w.chat.send('And web-02')).rejects.toThrow();
    expect(w.log).toEqual(['lost', 'turn_ended']);
  });

  it.each<[string, () => Promise<boolean>]>([
    ['read', async () => true],
    ['unsure', async () => false],
    ['unsure', () => new Promise(() => {})],
  ])('settles a message handed over before it says the lost reply ended: %s', async (outcome, history) => {
    stopClock();
    const w = await steered(history);
    const stopped = w.chat.interrupt();
    await vi.advanceTimersByTimeAsync(4000 + 3000);
    await stopped;
    expect(w.log).toEqual(['lost', outcome, 'turn_ended']);
  });

  it('refuses a message 4 seconds after its Stop when Codex does not say whether it started a turn, and stops one it names later', async () => {
    stopClock();
    const w = world();
    const stop = new AbortController();
    const sent = w.chat.send('Look at web-01', 'Look at web-01', stop.signal);
    sent.catch(() => {});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.chat.running).toBe(true);
    stop.abort();
    await vi.advanceTimersByTimeAsync(4000);
    await expect(sent).rejects.toThrow();
    expect(w.log).toEqual(['lost']);
    expect(w.chat.running).toBe(false);
    expect(w.left).toEqual([{ turnId: null, keep: 'turn-0' }]);
    w.answer('start').resolve(TURN);
    await settle();
    expect(w.left.at(-1)).toEqual({ turnId: TURN, keep: 'turn-0' });
  });

  it('leaves a message Codex named in time to the Stop that follows', async () => {
    stopClock();
    const w = world();
    const stop = new AbortController();
    const sent = w.chat.send('Look at web-01', 'Look at web-01', stop.signal);
    stop.abort();
    w.answer('start').resolve(TURN);
    await sent;
    const stopped = w.chat.interrupt();
    w.ends('interrupted');
    await stopped;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.log).toEqual(['user_message', 'turn_ended']);
    expect(w.left).toEqual([]);
  });

  it('takes no more messages on a thread where Codex never answered whether it started a turn', async () => {
    const w = world();
    const sent = w.chat.send('Look at web-01');
    w.answer('start').reject(new CodexRpcError('Codex did not answer "turn/start" in time'));
    await expect(sent).rejects.toThrow('Codex could not start this reply');
    expect(w.log).toEqual(['lost']);
    expect(w.chat.lost).toBe(true);
    expect(w.left).toEqual([{ turnId: null, keep: 'turn-0' }]);
  });

  it('keeps what a reply that ended waits for to seconds', async () => {
    stopClock();
    const silent = await steered(() => new Promise(() => {}));
    silent.ends();
    await vi.advanceTimersByTimeAsync(3000 + 3000);
    expect(silent.log).toEqual(['turn_ended', 'unsure']);
  });
});
