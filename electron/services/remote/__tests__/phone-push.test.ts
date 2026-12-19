// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWAY_AFTER_SECONDS, phonePushes, type IdleState, type PhonePush } from '../phone-push.js';

const HOST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

function world(hosts: string[] = [HOST], presence: { state: IdleState; idle: number } = { state: 'idle', idle: AWAY_AFTER_SECONDS }) {
  const sent: PhonePush[] = [];
  const badges: Array<number | undefined> = [];
  const state: { hosts: string[]; waiting: () => Promise<number> } = { hosts, waiting: async () => 0 };
  const awayListeners = new Set<() => void>();
  const thresholds: number[] = [];
  const pushes = phonePushes({
    hostIds: () => state.hosts,
    waiting: () => state.waiting(),
    send: ({ badge, ...push }) => {
      sent.push(push as PhonePush);
      badges.push(badge);
    },
    presence: {
      idleState: (threshold) => {
        thresholds.push(threshold);
        return presence.state;
      },
      idleSeconds: () => presence.idle,
      onAway: (listener) => {
        awayListeners.add(listener);
        return () => awayListeners.delete(listener);
      },
    },
  });
  // Pushes leave once the count is taken; every step of that is already settled by the next task.
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const goAway = () => [...awayListeners].forEach((listener) => listener());
  return { pushes, sent, badges, state, flush, presence, awayListeners, goAway, thresholds };
}

function present() {
  return { state: 'active' as IdleState, idle: 0 };
}

describe('what this computer tells its paired phones by push', () => {
  it('says an agent needs you as each question starts waiting, and that it was answered after', async () => {
    const w = world();
    w.pushes.asked('q-1');
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'needs', requestId: 'q-1' },
      { hostId: HOST, kind: 'answered', requestId: 'q-1' },
    ]);
  });

  it('says nothing of an answer to a question it never told', async () => {
    const w = world();
    w.pushes.answered('q-9');
    w.state.hosts = [];
    w.pushes.asked('q-1');
    w.state.hosts = [HOST];
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent).toEqual([]);
  });

  it('tells each host id its phones were paired under', async () => {
    const w = world([HOST, 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f']);
    w.pushes.asked('q-1');
    await w.flush();
    expect(w.sent.map((p) => p.hostId)).toEqual([HOST, 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f']);
  });

  it('says the agent replied once per message the phone sent, when that turn ends', async () => {
    const w = world();
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([]);
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c2', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'error', message: 'stopped' });
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([{ hostId: HOST, kind: 'replied', chatId: 'c1' }]);
  });

  it("says the agent is done once, when a scheduled run's own reply ends; later turns in that chat push like any chat", async () => {
    const w = world();
    w.pushes.chatEvent('run-1', { type: 'scheduled_run', schedule_id: 's1', due: 1 });
    w.pushes.chatEvent('run-1', { type: 'user_message', id: 'm', text: 'go' } as never);
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.phoneWrote('run-1');
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'done', chatId: 'run-1' },
      { hostId: HOST, kind: 'replied', chatId: 'run-1' },
    ]);
  });

  it("says done for each scheduled run's own chat", async () => {
    const w = world();
    for (const run of ['run-1', 'run-2']) {
      w.pushes.chatEvent(run, { type: 'scheduled_run', schedule_id: 's1', due: 1 });
      w.pushes.chatEvent(run, { type: 'turn_ended', outcome: 'error', message: 'stopped' });
    }
    await w.flush();
    expect(w.sent).toEqual([
      { hostId: HOST, kind: 'done', chatId: 'run-1' },
      { hostId: HOST, kind: 'done', chatId: 'run-2' },
    ]);
  });

  it('remembers up to 500 questions, and a chat the phone wrote to again as its newest', async () => {
    const w = world();
    for (let i = 0; i < 500; i++) w.pushes.asked(`q-${i}`);
    w.pushes.answered('q-0');
    await w.flush();
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'answered', requestId: 'q-0' });
    w.pushes.phoneWrote('c-0');
    for (let i = 1; i < 500; i++) w.pushes.phoneWrote(`c-${i}`);
    w.pushes.phoneWrote('c-0');
    w.pushes.phoneWrote('c-500');
    w.pushes.chatEvent('c-0', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'replied', chatId: 'c-0' });
  });

  it('remembers a bounded number of questions and chats', async () => {
    const w = world();
    for (let i = 0; i < 1_000; i++) w.pushes.asked(`q-${i}`);
    await w.flush();
    w.sent.length = 0;
    w.pushes.answered('q-0');
    w.pushes.answered('q-999');
    await w.flush();
    expect(w.sent.map((p) => (p.kind === 'answered' ? p.requestId : null))).toEqual(['q-999']);
  });

  it('carries the count of questions waiting here as the app icon count, taken when each push leaves', async () => {
    const w = world();
    let waiting = 2;
    w.state.waiting = async () => waiting;
    w.pushes.asked('q-1');
    await w.flush();
    waiting = 0;
    w.pushes.answered('q-1');
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.badges).toEqual([2, 0, 0]);
  });

  it('keeps the count within what the server takes, and sends the push without one when it cannot be counted', async () => {
    const w = world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answers: Array<() => Promise<number>> = [async () => 5_000, () => Promise.reject(new Error('no list'))];
    w.state.waiting = () => answers.shift()!();
    w.pushes.asked('q-1');
    w.pushes.asked('q-2');
    await w.flush();
    expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
    expect(w.badges).toEqual([999, undefined]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('sends pushes in the order they were asked for, even when a count comes back late', async () => {
    const w = world();
    let release: (n: number) => void = () => undefined;
    const answers: Array<() => Promise<number>> = [() => new Promise<number>((resolve) => (release = resolve)), async () => 0];
    w.state.waiting = () => answers.shift()!();
    w.pushes.asked('q-1');
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent).toEqual([]);
    release(1);
    await w.flush();
    expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'answered']);
    expect(w.badges).toEqual([1, 0]);
  });
});

describe('pushes only while the user is away from this computer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the system whether its idle time passed three minutes', async () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    expect(AWAY_AFTER_SECONDS).toBe(180);
    expect(w.thresholds).toEqual([AWAY_AFTER_SECONDS]);
  });

  it('sends nothing at the computer: no needs, replied or done', async () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('run-1', { type: 'scheduled_run', schedule_id: 's1', due: 1 });
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([]);
    w.pushes.answered('q-1');
  });

  it.each<IdleState>(['idle', 'locked', 'unknown'])('counts the system reading %s as away and pushes', async (state) => {
    const w = world([HOST], { state, idle: 0 });
    w.pushes.asked('q-1');
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'replied']);
  });

  it('drops a replied or done skipped at the computer; going away later does not send it', async () => {
    const w = world([HOST], present());
    w.pushes.phoneWrote('c1');
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('run-1', { type: 'scheduled_run', schedule_id: 's1', due: 1 });
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    w.presence.state = 'idle';
    w.goAway();
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    w.pushes.chatEvent('run-1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([]);
  });

  it('pushes a question still waiting when the screen locks or the system sleeps, once, with the count of then', async () => {
    const w = world([HOST], present());
    let waiting = 1;
    w.state.waiting = async () => waiting;
    w.pushes.asked('q-1');
    await w.flush();
    expect(w.sent).toEqual([]);
    expect(w.awayListeners.size).toBe(1);
    waiting = 3;
    w.presence.state = 'locked';
    w.goAway();
    w.goAway();
    await w.flush();
    expect(w.sent).toEqual([{ hostId: HOST, kind: 'needs', requestId: 'q-1' }]);
    expect(w.badges).toEqual([3]);
    expect(w.awayListeners.size).toBe(0);
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'answered', requestId: 'q-1' });
  });

  it('pushes a waiting question once the idle time passes the threshold, checking again if the user came back', async () => {
    vi.useFakeTimers();
    const w = world([HOST], { state: 'active', idle: 30 });
    w.pushes.asked('q-1');
    w.pushes.asked('q-2');
    await vi.advanceTimersByTimeAsync((AWAY_AFTER_SECONDS - 30) * 1000 - 1);
    expect(w.sent).toEqual([]);
    // The user touched the computer 10 seconds ago: still here, so wait out the rest again.
    w.presence.idle = 10;
    await vi.advanceTimersByTimeAsync(1);
    expect(w.sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    w.presence = Object.assign(w.presence, { state: 'idle', idle: AWAY_AFTER_SECONDS });
    await vi.advanceTimersByTimeAsync((AWAY_AFTER_SECONDS - 10) * 1000);
    expect(w.sent.map((p) => (p.kind === 'needs' ? p.requestId : null))).toEqual(['q-1', 'q-2']);
    expect(vi.getTimerCount()).toBe(0);
    expect(w.awayListeners.size).toBe(0);
  });

  it('never pushes a question answered before the user went away, and says nothing of its answer', async () => {
    vi.useFakeTimers();
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.pushes.answered('q-1');
    expect(vi.getTimerCount()).toBe(0);
    expect(w.awayListeners.size).toBe(0);
    w.presence.state = 'idle';
    w.goAway();
    await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
    expect(w.sent).toEqual([]);
  });

  it('still says a pushed question was answered while the user is at the computer', async () => {
    const w = world();
    w.pushes.asked('q-1');
    w.presence.state = 'active';
    w.presence.idle = 0;
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'answered']);
  });

  it('keeps one watch for several waiting questions and ends it when the last is answered', async () => {
    vi.useFakeTimers();
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.pushes.asked('q-2');
    expect([vi.getTimerCount(), w.awayListeners.size]).toEqual([1, 1]);
    w.pushes.answered('q-1');
    expect([vi.getTimerCount(), w.awayListeners.size]).toEqual([1, 1]);
    w.pushes.answered('q-2');
    expect([vi.getTimerCount(), w.awayListeners.size]).toEqual([0, 0]);
  });

  it('pushes a waiting question to the host ids paired when the user goes away, and none with no phone', async () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.state.hosts = [];
    w.presence.state = 'idle';
    w.goAway();
    await w.flush();
    expect(w.sent).toEqual([]);
    expect(w.awayListeners.size).toBe(0);
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent).toEqual([]);
  });
});
