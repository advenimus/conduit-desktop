// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConduitDb } from '../../backend/conduit-db.js';
import { AWAY_AFTER_SECONDS, phonePushes, sendPhonePush, type IdleState, type PhonePush, type PhonePushDeps } from '../phone-push.js';

const HOST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
// Captured before any test fakes timers: a flush always waits one real task.
const realSetTimeout = globalThis.setTimeout;

function world(hosts: string[] = [HOST], presence: { state: IdleState; idle: number } = { state: 'idle', idle: AWAY_AFTER_SECONDS }) {
  const sent: PhonePush[] = [];
  const badges: Array<number | undefined> = [];
  const state: { hosts: string[]; waiting: () => Promise<number>; deliver: PhonePushDeps['send']; goesOn: boolean } = {
    hosts,
    goesOn: false,
    waiting: async () => 0,
    deliver: async () => true,
  };
  const awayListeners = new Set<() => void>();
  const resumeListeners = new Set<() => void>();
  const thresholds: number[] = [];
  const pushes = phonePushes({
    hostIds: () => state.hosts,
    goesOn: () => state.goesOn,
    waiting: () => state.waiting(),
    send: (push) => {
      const { badge, ...rest } = push;
      sent.push(rest as PhonePush);
      badges.push(badge);
      return state.deliver(push);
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
      onResume: (listener) => {
        resumeListeners.add(listener);
        return () => resumeListeners.delete(listener);
      },
    },
  });
  // Pushes leave once the count is taken; every step of that is already settled by the next task.
  const flush = () => new Promise<void>((resolve) => realSetTimeout(resolve, 0));
  const goAway = () => [...awayListeners].forEach((listener) => listener());
  const resume = () => [...resumeListeners].forEach((listener) => listener());
  const watching = () => awayListeners.size + resumeListeners.size + vi.getTimerCount();
  return { pushes, sent, badges, state, flush, presence, awayListeners, resumeListeners, goAway, resume, watching, thresholds };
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

  it('says nothing for a reply another message follows at once, and tells the last one', async () => {
    const w = world();
    w.pushes.phoneWrote('c1');
    w.state.goesOn = true;
    w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
    await w.flush();
    expect(w.sent).toEqual([]);
    w.state.goesOn = false;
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
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks the system whether its idle time passed the away threshold', () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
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
  });

  it('says in the log that it holds a question while the user is at the computer', () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    expect(console.info).toHaveBeenCalledWith('[remote] holding a phone push while the user is at the computer');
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
    expect(w.watching()).toBe(0);
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'answered', requestId: 'q-1' });
  });

  it('pushes a waiting question once the idle time passes the threshold, checking again if the user came back', async () => {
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
    await w.flush();
    expect(w.sent.map((p) => (p.kind === 'needs' ? p.requestId : null))).toEqual(['q-1', 'q-2']);
    expect(w.watching()).toBe(0);
  });

  it('never pushes needs for a question answered before the user went away', async () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.pushes.answered('q-1');
    expect(w.watching()).toBe(0);
    w.presence.state = 'idle';
    w.goAway();
    await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
    await w.flush();
    expect(w.sent.filter((p) => p.kind === 'needs')).toEqual([]);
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

  it('keeps one watch for several waiting questions and ends it when the last is answered', () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.pushes.asked('q-2');
    expect([vi.getTimerCount(), w.awayListeners.size, w.resumeListeners.size]).toEqual([1, 1, 1]);
    w.pushes.answered('q-1');
    expect([vi.getTimerCount(), w.awayListeners.size, w.resumeListeners.size]).toEqual([1, 1, 1]);
    w.pushes.answered('q-2');
    expect(w.watching()).toBe(0);
  });

  it('pushes a waiting question to the host ids paired when the user goes away, and none with no phone', async () => {
    const w = world([HOST], present());
    w.pushes.asked('q-1');
    w.state.hosts = [];
    w.presence.state = 'idle';
    w.goAway();
    await w.flush();
    expect(w.sent).toEqual([]);
    expect(w.watching()).toBe(0);
    w.pushes.answered('q-1');
    await w.flush();
    expect(w.sent).toEqual([]);
  });

  describe('the icon count stays right when a question is answered at the computer', () => {
    it('corrects the count with a quiet answered when a held question is answered and the count changed', async () => {
      const w = world();
      let waiting = 1;
      w.state.waiting = async () => waiting;
      w.pushes.asked('q-1');
      await w.flush();
      w.presence.state = 'active';
      waiting = 2;
      w.pushes.asked('q-2');
      waiting = 1;
      w.pushes.answered('q-1');
      await w.flush();
      waiting = 0;
      w.pushes.answered('q-2');
      await w.flush();
      expect(w.sent).toEqual([
        { hostId: HOST, kind: 'needs', requestId: 'q-1' },
        { hostId: HOST, kind: 'answered', requestId: 'q-1' },
        { hostId: HOST, kind: 'answered', requestId: 'q-2' },
      ]);
      expect(w.badges).toEqual([1, 1, 0]);
    });

    it('sends nothing for an unpushed question whose answer leaves the count the phone already has', async () => {
      const w = world();
      let waiting = 1;
      w.state.waiting = async () => waiting;
      w.pushes.asked('q-1');
      await w.flush();
      w.presence.state = 'active';
      waiting = 2;
      w.pushes.asked('q-2');
      waiting = 1;
      w.pushes.answered('q-2');
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs']);
    });

    it('sends nothing for an unpushed question when this computer never gave the phones a count', async () => {
      const w = world([HOST], present());
      w.state.waiting = async () => 1;
      w.pushes.asked('q-1');
      w.state.waiting = async () => 0;
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.sent).toEqual([]);
    });

    it('corrects the count when the last push carrying one did not go out', async () => {
      const w = world();
      w.state.waiting = async () => 1;
      w.state.deliver = async () => false;
      w.pushes.phoneWrote('c1');
      w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
      await w.flush();
      w.state.deliver = async () => true;
      w.presence.state = 'active';
      w.pushes.asked('q-1');
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['replied', 'answered']);
    });
  });

  describe('a held question is either delivered or still held', () => {
    it('holds a question again when its needs did not go out, and sends it when the system wakes with the user away', async () => {
      const w = world([HOST], present());
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      w.presence.state = 'idle';
      w.goAway();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs']);
      expect(w.resumeListeners.size).toBe(1);
      // Only the first of the tries after a failure while away.
      expect(vi.getTimerCount()).toBe(1);
      w.state.deliver = async () => true;
      w.resume();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
      expect(w.watching()).toBe(0);
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.sent.at(-1)).toEqual({ hostId: HOST, kind: 'answered', requestId: 'q-1' });
    });

    it('keeps holding on wake while the user is at the computer, and sends at the next away signal', async () => {
      const w = world([HOST], present());
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      w.presence.state = 'idle';
      w.goAway();
      await w.flush();
      w.state.deliver = async () => true;
      w.presence.state = 'active';
      w.resume();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs']);
      w.presence.state = 'locked';
      w.goAway();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
    });

    it('does not hold again a question answered while its needs was on the way', async () => {
      const w = world([HOST], present());
      let fail: (ok: boolean) => void = () => undefined;
      w.state.deliver = () => new Promise<boolean>((resolve) => (fail = resolve));
      w.pushes.asked('q-1');
      w.presence.state = 'idle';
      w.goAway();
      await w.flush();
      w.state.deliver = async () => true;
      w.pushes.answered('q-1');
      fail(false);
      await w.flush();
      expect(w.watching()).toBe(0);
      w.resume();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'answered']);
    });

    it('sends again at once when the system woke while the needs was on the way and the send then failed, the user away', async () => {
      const w = world([HOST], present());
      let settle: (ok: boolean) => void = () => undefined;
      w.state.deliver = () => new Promise<boolean>((resolve) => (settle = resolve));
      w.pushes.asked('q-1');
      w.presence.state = 'idle';
      w.goAway();
      await w.flush();
      expect(w.resumeListeners.size).toBe(1);
      w.resume();
      w.state.deliver = async () => true;
      settle(false);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
      expect(w.watching()).toBe(0);
    });

    it('waits out the idle time when the system woke during the send and the user is at the computer when it fails', async () => {
      const w = world([HOST], present());
      let settle: (ok: boolean) => void = () => undefined;
      w.state.deliver = () => new Promise<boolean>((resolve) => (settle = resolve));
      w.pushes.asked('q-1');
      w.presence.state = 'idle';
      w.goAway();
      await w.flush();
      w.presence = Object.assign(w.presence, { state: 'active', idle: 0 });
      w.resume();
      w.state.deliver = async () => true;
      settle(false);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs']);
      expect(vi.getTimerCount()).toBe(1);
      w.presence = Object.assign(w.presence, { state: 'idle', idle: AWAY_AFTER_SECONDS });
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
    });

    it('waits out the idle time when the send fails with the user back at the computer', async () => {
      const w = world([HOST], present());
      let settle: (ok: boolean) => void = () => undefined;
      w.state.deliver = () => new Promise<boolean>((resolve) => (settle = resolve));
      w.pushes.asked('q-1');
      w.presence.state = 'locked';
      w.goAway();
      await w.flush();
      w.presence = Object.assign(w.presence, { state: 'active', idle: 0 });
      w.state.deliver = async () => true;
      settle(false);
      await w.flush();
      w.presence = Object.assign(w.presence, { state: 'idle', idle: AWAY_AFTER_SECONDS });
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
    });

    it('arms the idle timer on a wake at the computer, so a question held after a failure goes out once the user leaves', async () => {
      const w = world([HOST], present());
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      w.presence.state = 'locked';
      w.goAway();
      await w.flush();
      w.state.deliver = async () => true;
      w.presence = Object.assign(w.presence, { state: 'active', idle: 0 });
      w.resume();
      // The idle timer, in place of the tries after a failure while away.
      expect(vi.getTimerCount()).toBe(1);
      w.presence = Object.assign(w.presence, { state: 'idle', idle: AWAY_AFTER_SECONDS });
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
      expect(w.watching()).toBe(0);
    });

    it('sends again only to the host ids whose push did not go out, and tells every host of the answer', async () => {
      const OTHER = 'aaaaaaaa-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
      const w = world([HOST, OTHER]);
      w.state.deliver = async (push) => push.hostId === HOST;
      w.pushes.asked('q-1');
      await w.flush();
      w.state.deliver = async () => true;
      w.resume();
      await w.flush();
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.sent.map((p) => `${p.kind} ${p.hostId === HOST ? 'host' : 'other'}`)).toEqual([
        'needs host',
        'needs other',
        'needs other',
        'answered host',
        'answered other',
      ]);
    });

    it('a failure after a wake sends only its own question again', async () => {
      const w = world();
      let settle: (ok: boolean) => void = () => undefined;
      w.state.deliver = (push) =>
        push.kind === 'needs' && push.requestId === 'q-2' && !w.sent.slice(0, -1).some((p) => p.kind === 'needs' && p.requestId === 'q-2')
          ? new Promise<boolean>((resolve) => (settle = resolve))
          : Promise.resolve(false);
      w.pushes.asked('q-1');
      await w.flush();
      w.pushes.asked('q-2');
      await w.flush();
      w.resume();
      await w.flush();
      settle(false);
      await w.flush();
      expect(w.sent.map((p) => (p.kind === 'needs' ? p.requestId : p.kind))).toEqual(['q-1', 'q-2', 'q-1', 'q-2']);
    });
  });

  describe('a needs that fails while the user stays away', () => {
    const minutes = (m: number) => m * 60 * 1000;
    const needsSent = (w: ReturnType<typeof world>) => w.sent.filter((p) => p.kind === 'needs').map((p) => (p.kind === 'needs' ? p.requestId : ''));

    it('is tried again at 1, 5, 15 and 60 minutes after the failure, then waits for the next lock, sleep or wake', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      expect(vi.getTimerCount()).toBe(1);
      expect(await triesOf(w, 'q-1', 600)).toEqual([1, 5, 15, 60]);
      expect(vi.getTimerCount()).toBe(0);
      w.state.deliver = async () => true;
      w.resume();
      await w.flush();
      expect(needsSent(w)).toHaveLength(6);
      expect(w.watching()).toBe(0);
    });

    /** The minutes, of the next `span`, in which a needs for `requestId` went out. */
    async function triesOf(w: ReturnType<typeof world>, requestId: string, span: number): Promise<number[]> {
      const count = () => needsSent(w).filter((id) => id === requestId).length;
      const tries: number[] = [];
      let last = count();
      for (let minute = 1; minute <= span; minute++) {
        // The async timer advance drains sends and their promise callbacks without
        // sleeping for a real timer for every simulated minute.
        await vi.advanceTimersByTimeAsync(minutes(1));
        if (count() !== last) tries.push(minute);
        last = count();
      }
      return tries;
    }

    it('gives a later failure its own full schedule after a retry got through', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      w.state.deliver = async () => true;
      expect(await triesOf(w, 'q-1', 10)).toEqual([1]);
      w.state.deliver = async () => false;
      w.pushes.asked('q-2');
      await w.flush();
      expect(await triesOf(w, 'q-2', 600)).toEqual([1, 5, 15, 60]);
    });

    it('gives a later failure its own full schedule after an earlier one used all its tries', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      expect(await triesOf(w, 'q-1', 600)).toEqual([1, 5, 15, 60]);
      w.state.deliver = async () => true;
      w.pushes.phoneWrote('c1');
      w.pushes.chatEvent('c1', { type: 'turn_ended', outcome: 'done' });
      await w.flush();
      w.state.deliver = async () => false;
      w.pushes.asked('q-2');
      await w.flush();
      expect(await triesOf(w, 'q-2', 600)).toEqual([1, 5, 15, 60]);
    });

    it('sends a question held after a failure once, right away, when another push gets through while the user is away', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      expect(await triesOf(w, 'q-1', 600)).toEqual([1, 5, 15, 60]);
      w.state.deliver = async () => true;
      w.pushes.asked('q-2');
      await w.flush();
      expect(needsSent(w).slice(-2)).toEqual(['q-2', 'q-1']);
      expect(await triesOf(w, 'q-1', 600)).toEqual([]);
      expect(w.watching()).toBe(0);
    });

    it('does not start another round when the question it sent again fails, nor when a retry gets through', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      expect(await triesOf(w, 'q-1', 600)).toEqual([1, 5, 15, 60]);
      w.state.deliver = async (push) => push.kind === 'needs' && push.requestId === 'q-2';
      w.pushes.asked('q-2');
      await w.flush();
      expect(needsSent(w).slice(-2)).toEqual(['q-2', 'q-1']);
      expect(await triesOf(w, 'q-1', 600)).toEqual([]);
      w.state.deliver = async () => true;
      w.resume();
      await w.flush();
      expect(needsSent(w).filter((id) => id === 'q-1')).toHaveLength(7);
      expect(w.watching()).toBe(0);
    });

    it('keeps one timer for every question held after a failure, started again by each fresh failure', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      await vi.advanceTimersByTimeAsync(30_000);
      w.pushes.asked('q-2');
      await w.flush();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      await w.flush();
      expect(needsSent(w)).toEqual(['q-1', 'q-2']);
      await vi.advanceTimersByTimeAsync(30_000);
      await w.flush();
      expect(needsSent(w)).toEqual(['q-1', 'q-2', 'q-1', 'q-2']);
    });

    it('stops trying as soon as nothing failed is held', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.watching()).toBe(0);
      await vi.advanceTimersByTimeAsync(minutes(120));
      expect(needsSent(w)).toEqual(['q-1']);
    });

    it('hands over to the idle timer when the user comes back', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      w.state.deliver = async () => true;
      w.presence = Object.assign(w.presence, { state: 'active', idle: 0 });
      await vi.advanceTimersByTimeAsync(minutes(1));
      await w.flush();
      expect(needsSent(w)).toEqual(['q-1']);
      expect(vi.getTimerCount()).toBe(1);
      w.presence = Object.assign(w.presence, { state: 'idle', idle: AWAY_AFTER_SECONDS });
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_SECONDS * 1000);
      await w.flush();
      expect(needsSent(w)).toEqual(['q-1', 'q-1']);
      expect(w.watching()).toBe(0);
    });

    it('starts the tries again from the first after a signal sends them', async () => {
      const w = world();
      w.state.deliver = async () => false;
      w.pushes.asked('q-1');
      await w.flush();
      await vi.advanceTimersByTimeAsync(minutes(5));
      await w.flush();
      expect(needsSent(w)).toHaveLength(3);
      w.goAway();
      await w.flush();
      expect(needsSent(w)).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(minutes(1));
      await w.flush();
      expect(needsSent(w)).toHaveLength(5);
    });
  });

  describe('the push queue', () => {
    it('lets an answer through when an earlier push never gets a response', async () => {
      const w = world();
      const calls: string[] = [];
      const db = new ConduitDb(async (body, signal) => {
        calls.push(JSON.parse(body).args.p_kind);
        if (calls.length === 1) {
          await new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('timeout'))));
        }
        return { status: 200, body: JSON.stringify({ data: { devices: 1 } }) };
      });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      w.state.deliver = (push) => sendPhonePush(db, push);
      w.pushes.asked('q-1');
      await w.flush();
      w.pushes.answered('q-1');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls).toEqual(['needs', 'answered']);
      expect(w.watching()).toBe(0);
    });

    it('retains the failed pairing list through a network error and sends the answer to all phones', async () => {
      const w = world();
      const pairing = '44236813-2015-461f-8ca4-f2a09574aa65';
      const calls: Record<string, unknown>[] = [];
      const db = new ConduitDb(async (body) => {
        calls.push(JSON.parse(body).args);
        if (calls.length === 1) return { status: 503, body: JSON.stringify({ error: { code: '55000', details: JSON.stringify([pairing]) } }) };
        if (calls.length === 2) throw new Error('offline');
        return { status: 200, body: JSON.stringify({ data: { devices: 1 } }) };
      });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      w.state.deliver = (push) => sendPhonePush(db, push);
      w.pushes.asked('q-1');
      await w.flush();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      w.pushes.answered('q-1');
      await w.flush();
      expect(calls.map((args) => [args.p_kind, args.p_pairing_ids])).toEqual([
        ['needs', undefined], ['needs', [pairing]], ['needs', [pairing]], ['answered', undefined],
      ]);
      expect(w.watching()).toBe(0);
    });

    it('waits for the needs request to finish before sending its answer and cleared badge', async () => {
      const w = world();
      let release!: (ok: boolean) => void;
      let waiting = 1;
      w.state.waiting = async () => waiting;
      w.state.deliver = (push) => push.kind === 'needs'
        ? new Promise<boolean>((resolve) => { release = resolve; })
        : Promise.resolve(true);
      w.pushes.asked('q-1');
      await w.flush();
      waiting = 0;
      w.pushes.answered('q-1');
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs']);
      release(true);
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'answered']);
      expect(w.badges).toEqual([1, 0]);
      expect(w.watching()).toBe(0);
    });

    it('keeps sending after a push that throws, and holds the question that could not go out', async () => {
      const w = world();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      w.state.waiting = () => {
        throw new TypeError('broken count');
      };
      w.pushes.asked('q-1');
      await w.flush();
      expect(w.sent).toEqual([]);
      expect(warn).toHaveBeenCalledWith('[remote] could not send a push to the paired phones', { name: 'TypeError' });
      w.state.waiting = async () => 0;
      w.pushes.asked('q-2');
      await w.flush();
      // q-2 getting through sends the held q-1 with it.
      expect(w.sent.map((p) => (p.kind === 'needs' ? p.requestId : p.kind))).toEqual(['q-2', 'q-1']);
      expect(w.watching()).toBe(0);
    });

    it('counts a send that throws or rejects as not gone out', async () => {
      const w = world();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      w.state.deliver = () => Promise.reject(new TypeError('broken send'));
      w.pushes.asked('q-1');
      await w.flush();
      expect(warn).toHaveBeenCalledWith('[remote] could not send a push to the paired phones', { name: 'TypeError' });
      w.state.deliver = async () => true;
      w.resume();
      await w.flush();
      expect(w.sent.map((p) => p.kind)).toEqual(['needs', 'needs']);
      expect(w.watching()).toBe(0);
    });
  });
});
