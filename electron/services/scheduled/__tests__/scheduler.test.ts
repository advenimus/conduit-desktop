// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAN_KEEP_MS, Scheduler, type SchedulerDeps } from '../scheduler.js';
import type { ScheduledChatSetup } from '../scheduled-chat.js';
import { runWhileWanted } from '../../request-caller.js';
import type { ChatStartOptions } from '../../chats/chat-host.js';
import type { ChatProvider } from '../../chats/chat-events.js';
import { typed } from '../../../ipc/__tests__/open-saved-fake.js';
import { TypedWords } from '../../chats/typed-words.js';

// Set before the tables below are built, so every time in this file is in one zone with daylight saving time.
const zoneBefore = process.env.TZ;
process.env.TZ = 'America/Toronto';
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const HOME = { id: 'v-home', name: 'Home' };

function setup(over: Partial<ScheduledChatSetup> = {}): ScheduledChatSetup {
  return {
    name: 'Backup check',
    instructions: 'Check the backups on nas-01.',
    provider: 'claude',
    model: null,
    effort: null,
    approvalMode: 'full_auto',
    reach: { kind: 'chosen', vaults: [HOME] },
    memoryOff: false,
    timing: { kind: 'daily', hour: 9, minute: 0 },
    ...over,
  };
}

interface Started {
  chatId: string;
  provider: ChatProvider;
  options: ChatStartOptions;
  sent: string[];
}

function world() {
  let ids = 0;
  let chats = 0;
  const started: Started[] = [];
  const working = new Set<string>();
  const open = new Set<string>(['v-home']);
  let saved: unknown[] = [];
  let viewer: string | null = 'user-1';
  const changed = vi.fn();
  const unlock: string[] = [];
  const plan = { paid: true, asked: 0 };
  const deps: SchedulerDeps = {
    store: {
      status: async () => 'saved',
      load: async () => structuredClone(saved),
      save: async (list) => {
        saved = structuredClone(list) as unknown[];
      },
      startOver: async () => {},
    },
    host: {
      typed,
      start: (provider, options = {}) => {
        const chatId = `0000000${++chats}-0000-4000-8000-000000000000`.slice(-36);
        started.push({ chatId, provider, options, sent: [] });
        return chatId;
      },
      send: async (chatId, words) => {
        started.find((s) => s.chatId === chatId)!.sent.push(words.text);
      },
      fail: () => true,
      isWorking: (chatId) => working.has(chatId),
      firstEvent: async () => {},
    },
    now: () => Date.now(),
    newId: () => `${String(++ids).padStart(8, '0')}-1111-4222-8333-444455556666`,
    viewer: () => viewer,
    vaults: { isOpen: (id) => open.has(id), anyOpen: () => open.size > 0 },
    changed,
    plan: {
      runsAllowed: async () => {
        plan.asked++;
        return plan.paid;
      },
    },
    unlockWaits: {
      waits: ({ scheduleId, name, waiting }) => unlock.push(`waits ${scheduleId.slice(0, 8)} ${name} ${JSON.stringify(waiting)}`),
      done: (scheduleId) => unlock.push(`done ${scheduleId.slice(0, 8)}`),
    },
  };
  return {
    deps,
    plan,
    unlock,
    started,
    working,
    open,
    changed,
    saved: () => saved,
    setSaved: (list: unknown[]) => {
      saved = list;
    },
    signIn: (id: string | null) => {
      viewer = id;
    },
  };
}

/** Moves the fake clock on, letting the scheduler's timers fire as they come due. */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at(2026, 12, 3, 8, 0));
});
afterEach(() => {
  vi.useRealTimers();
});

async function running(w: ReturnType<typeof world>) {
  const scheduler = new Scheduler(w.deps);
  await scheduler.start();
  return scheduler;
}

describe('saved scheduled chats', () => {
  it.each([
    ['a new one', (scheduler: Scheduler) => scheduler.create(setup({ name: 'Second' }))],
    ['a change', (scheduler: Scheduler, id: string) => scheduler.update(id, setup({ name: 'Changed' }))],
    ['a pause', (scheduler: Scheduler, id: string) => scheduler.setPaused(id, true)],
    ['a deletion', (scheduler: Scheduler, id: string) => scheduler.remove(id)],
  ])('stay as they are when the agent left while it waited for its turn: %s', async (_what, act) => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    const save = w.deps.store.save;
    let go = () => {};
    w.deps.store.save = async (list) => {
      await new Promise<void>((resolve) => (go = resolve));
      await save(list);
    };
    const saving = scheduler.setPaused(id, false);
    let left = false;
    const answer = runWhileWanted<unknown>(() => (left ? 'left' : null), () => act(scheduler, id));
    await vi.advanceTimersByTimeAsync(0);
    left = true;
    w.deps.store.save = save;
    go();
    await saving;
    expect(await answer).toBe('left');
    expect(scheduler.list().map(({ name, paused }) => [name, paused])).toEqual([['Backup check', false]]);
    scheduler.stop();
  });

  it('does not publish a pause or a deletion that failed to save', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    const save = w.deps.store.save;
    w.deps.store.save = async () => { throw new Error('disk full'); };
    await expect(scheduler.setPaused(id, true)).rejects.toThrow('disk full');
    expect(scheduler.list()[0].paused).toBe(false);
    await expect(scheduler.remove(id)).rejects.toThrow('disk full');
    expect(scheduler.list()[0].id).toBe(id);
    expect(await scheduler.saving()).toBe('write_failed');
    w.deps.store.save = save;
    await scheduler.setPaused(id, true);
    expect(await scheduler.saving()).toBe('saved');
    scheduler.stop();
  });

  it('keeps what a provider said about refused instructions out of the log, and shows it in the run', async () => {
    const w = world();
    const reason = 'Codex could not start this reply (invalid input: use hunter2)\n\nDetails: Check the backups with hunter2';
    const failed = vi.fn(() => true);
    w.deps.host.send = async () => Promise.reject(new Error(reason));
    w.deps.host.fail = failed;
    const logged = (['log', 'warn', 'error', 'info', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    try {
      const scheduler = await running(w);
      const { id } = await scheduler.create(setup());
      await expect(scheduler.runNow(id)).resolves.toBeTypeOf('string');
      await pass(0);
      scheduler.stop();
      const text = JSON.stringify(logged.flatMap((spy) => spy.mock.calls));
      expect(text).toContain('did not take its instructions');
      expect(text).not.toContain('hunter2');
      expect(failed).toHaveBeenCalledWith(expect.any(String), reason);
    } finally {
      for (const spy of logged) spy.mockRestore();
    }
  });

  it('does not send instructions until it can persist the run, and retries only on the next timer', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    const save = w.deps.store.save;
    const failed = vi.fn(() => true);
    w.deps.host.fail = failed;
    w.deps.store.save = async () => { throw new Error('disk full'); };
    vi.setSystemTime(Date.now() + HOUR);
    await scheduler.check();
    await scheduler.check();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(w.started.flatMap((s) => s.sent)).toEqual([]);
    expect(scheduler.list()[0].lastRunChatId).toBeNull();
    w.deps.store.save = save;
    await pass(MINUTE);
    expect(w.started.flatMap((s) => s.sent)).toEqual([setup().instructions]);
    scheduler.stop();
    const restarted = await running(w);
    expect(w.started.flatMap((s) => s.sent)).toEqual([setup().instructions]);
    restarted.stop();
  });

  it('keeps a saved entry this build cannot read and writes it back as it was', async () => {
    const w = world();
    const newer = { id: 'from-a-newer-build', timing: { kind: 'monthly', day: 1 } };
    w.setSaved([newer]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scheduler = await running(w);
    await scheduler.create(setup());
    expect(w.saved()).toHaveLength(2);
    expect(w.saved()).toContainEqual(newer);
    scheduler.stop();
  });
});

describe('runs on a timer', () => {
  it('starts a run once a daily time passes, as a normal chat with the instructions as its first message', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await pass(59 * MINUTE);
    expect(w.started).toEqual([]);
    await pass(MINUTE);
    expect(w.started).toHaveLength(1);
    const [run] = w.started;
    expect(run.provider).toBe('claude');
    expect(run.options).toEqual({
      model: null,
      effort: null,
      approvalMode: 'full_auto',
      reach: { kind: 'chosen', vaults: [HOME] },
      context: { kind: 'scheduled', name: 'Backup check' },
      run: { scheduleId: id, due: at(2026, 12, 3, 9, 0), late: false },
    });
    expect(run.sent).toEqual(['Check the backups on nas-01.']);
    scheduler.stop();
  });

  it('sends the copy to keep that was made before the run was saved, as a vault may lock meanwhile', async () => {
    const w = world();
    let open = true;
    const sent: TypedWords[] = [];
    w.deps.host.typed = (text) => new TypedWords(text, (words) => (open ? { text: words.replace('nightingale', '[hidden]'), masked: true } : { text: words }));
    w.deps.host.send = async (_chatId, words) => void sent.push(words);
    const scheduler = await running(w);
    await scheduler.create(setup({ instructions: 'Log in with nightingale' }));
    const { save } = w.deps.store;
    w.deps.store.save = async (list) => {
      open = false;
      await save(list);
    };
    await pass(24 * 60 * 60_000);
    expect(sent.map((words) => words.kept)).toEqual([{ text: 'Log in with [hidden]', masked: true }]);
    scheduler.stop();
  });

  it('starts the run at its time, not up to a check later', async () => {
    vi.setSystemTime(at(2026, 12, 3, 8, 0) + 30_000);
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(at(2026, 12, 3, 9) - Date.now());
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 9)]);
    scheduler.stop();
  });

  it('runs again at each run time, once each', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(3 * DAY);
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 9), at(2026, 12, 4, 9), at(2026, 12, 5, 9)]);
    scheduler.stop();
  });

  it.each([
    ['weekly', { kind: 'weekly', weekday: 1, hour: 7, minute: 30 }, at(2026, 12, 7, 7, 30)],
    ['monthly', { kind: 'monthly', day: 4, hour: 8, minute: 0 }, at(2026, 12, 4, 8, 0)],
    ['every so many hours', { kind: 'hours', every: 6, from: at(2026, 12, 3, 8) }, at(2026, 12, 3, 14, 0)],
  ] as const)('fires a %s timer at its run time', async (_kind, timing, due) => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup({ timing }));
    await pass(due - Date.now() - MINUTE);
    expect(w.started).toEqual([]);
    await pass(MINUTE);
    expect(w.started.map((s) => s.options.run?.due)).toEqual([due]);
    scheduler.stop();
  });

  it('gives each run the approval mode, model, provider and vaults of its own scheduled chat', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup({ approvalMode: 'ask', provider: 'codex', model: 'gpt-5', reach: { kind: 'all' } }));
    await scheduler.create(setup({ approvalMode: 'full_auto' }));
    await pass(HOUR);
    expect(w.started.map((s) => [s.provider, s.options.approvalMode, s.options.model, s.options.reach?.kind])).toEqual([
      ['codex', 'ask', 'gpt-5', 'all'],
      ['claude', 'full_auto', null, 'chosen'],
    ]);
    scheduler.stop();
  });

  it('starts each run with memory off when its scheduled chat has it off, and with memory otherwise', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup({ name: 'Quiet', memoryOff: true }));
    await scheduler.create(setup({ name: 'Remembering' }));
    await pass(HOUR);
    expect(w.started.map((s) => s.options.memoryOff)).toEqual([true, undefined]);
    scheduler.stop();
  });

  it('starts each run at the effort of its own scheduled chat', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup({ name: 'High', effort: 'high' }));
    await scheduler.create(setup({ name: 'Default', provider: 'codex' }));
    await pass(HOUR);
    expect(w.started.map((s) => [s.provider, s.options.effort])).toEqual([['claude', 'high'], ['codex', null]]);
    scheduler.stop();
  });

  it('has no cap on how many scheduled chats run', async () => {
    const w = world();
    const first = await running(w);
    await first.create(setup());
    first.stop();
    // Saved together rather than made one at a time: each one made checks every one before it.
    const [made] = w.saved() as Array<Record<string, unknown>>;
    w.setSaved(Array.from({ length: 300 }, (_, i) => ({ ...made, id: `${String(i).padStart(8, '0')}-1111-4222-8333-444455556666`, name: `Check ${i}` })));
    const scheduler = await running(w);
    expect(scheduler.list()).toHaveLength(300);
    await pass(HOUR);
    expect(w.started).toHaveLength(300);
    scheduler.stop();
  });

  it('a run that cannot start does not hold up the others or stop the timer', async () => {
    const w = world();
    const start = w.deps.host.start;
    w.deps.host.start = (provider, options) => {
      if (provider === 'codex') throw new Error('Codex chats are not available in this version of Conduit.');
      return start(provider, options);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scheduler = await running(w);
    await scheduler.create(setup({ name: 'Broken', provider: 'codex' }));
    await scheduler.create(setup({ name: 'Fine' }));
    await pass(DAY + HOUR);
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 9), at(2026, 12, 4, 9)]);
    warn.mockRestore();
    scheduler.stop();
  });
});

describe('missed runs', () => {
  it('after a sleep that missed several run times, starts exactly one run, late, for the newest', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    vi.setSystemTime(at(2026, 12, 6, 14, 0));
    await scheduler.check();
    expect(w.started.map((s) => s.options.run)).toEqual([{ scheduleId: scheduler.list()[0].id, due: at(2026, 12, 6, 9), late: true }]);
    await pass(HOUR);
    expect(w.started).toHaveLength(1);
    expect(scheduler.list()[0].nextRunAt).toBe(at(2026, 12, 7, 9));
    scheduler.stop();
  });

  it('after the app was off past several run times, starts one late run once it runs again', async () => {
    const w = world();
    const first = await running(w);
    await first.create(setup());
    first.stop();
    vi.setSystemTime(at(2026, 12, 9, 7, 0));
    const second = await running(w);
    expect(w.started.map((s) => [s.options.run?.due, s.options.run?.late])).toEqual([[at(2026, 12, 8, 9), true]]);
    second.stop();
  });

  it('a run at its time, or started with Run now, is not late', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await pass(HOUR);
    await scheduler.runNow(id);
    expect(w.started.map((s) => s.options.run?.late)).toEqual([false, false]);
    scheduler.stop();
  });

  it('a run that starts more than two minutes after its time is late; up to two minutes is on time', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await scheduler.create(setup({ name: 'Patch report', timing: { kind: 'daily', hour: 9, minute: 1 } }));
    await pass(HOUR + 3 * MINUTE);
    vi.setSystemTime(at(2026, 12, 3, 9, 3));
    w.open.add('v-home');
    await scheduler.check();
    expect(w.started.map((s) => [s.options.run?.due, s.options.run?.late])).toEqual([
      [at(2026, 12, 3, 9, 0), true],
      [at(2026, 12, 3, 9, 1), false],
    ]);
    scheduler.stop();
  });

  it('a run that waited for a vault to open runs once, late', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(3 * DAY);
    w.open.add('v-home');
    await scheduler.check();
    expect(w.started.map((s) => [s.options.run?.due, s.options.run?.late])).toEqual([[at(2026, 12, 5, 9), true]]);
    scheduler.stop();
  });
});

describe('a run that waits for an unlock', () => {
  it('tells the user once when a due run starts waiting for a vault to be unlocked, and when it stops', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(2 * HOUR);
    expect(w.unlock).toEqual([`waits 00000001 Backup check ${JSON.stringify({ on: 'vaults', vaults: [HOME] })}`]);
    await pass(2 * DAY);
    await scheduler.check();
    expect(w.unlock).toHaveLength(1);
    w.open.add('v-home');
    await scheduler.check();
    expect(w.unlock).toEqual([`waits 00000001 Backup check ${JSON.stringify({ on: 'vaults', vaults: [HOME] })}`, 'done 00000001']);
    expect(w.started.map((s) => s.options.run?.late)).toEqual([true]);
    scheduler.stop();
  });

  it('tells of a run that waits for any vault, and not of one that waits for its last run', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup({ reach: { kind: 'all' } }));
    await pass(HOUR);
    w.working.add(w.started[0].chatId);
    await pass(DAY);
    expect(w.unlock).toEqual([]);
    w.working.clear();
    w.open.clear();
    await scheduler.check();
    expect(w.unlock).toEqual([`waits 00000001 Backup check ${JSON.stringify({ on: 'any_vault' })}`]);
    scheduler.stop();
  });

  it('a wait that ends without a run (paused, removed or signed out) is done too', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    const { id: other } = await scheduler.create(setup({ name: 'Patch report' }));
    const { id: third } = await scheduler.create(setup({ name: 'Disk report' }));
    await pass(2 * HOUR);
    expect(w.unlock).toHaveLength(3);
    await scheduler.setPaused(id, true);
    await scheduler.remove(other);
    expect(w.unlock.slice(3)).toEqual(['done 00000001', 'done 00000002']);
    w.signIn('user-2');
    await scheduler.check();
    expect(w.unlock.slice(5)).toEqual([`done ${third.slice(0, 8)}`]);
    scheduler.stop();
  });
});

describe('a run that needs the user', () => {
  it('waits as long as it takes: nothing closes it, and the next run time waits for it to finish', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    const [run] = w.started;
    w.working.add(run.chatId);
    await pass(3 * DAY);
    expect(w.started).toHaveLength(1);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'previous_run', chatId: run.chatId });
    w.working.delete(run.chatId);
    await scheduler.check();
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 9), at(2026, 12, 6, 9)]);
    scheduler.stop();
  });
});

describe('what a run waits for', () => {
  it('waits while a vault it reaches is not open, then starts once it opens', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(2 * HOUR);
    expect(w.started).toEqual([]);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    w.open.add('v-home');
    await scheduler.check();
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 9)]);
    expect(scheduler.list()[0].waiting).toBeNull();
    scheduler.stop();
  });

  it('with all open vaults, waits until any vault is open', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup({ reach: { kind: 'all' } }));
    await pass(2 * HOUR);
    expect([w.started, scheduler.list()[0].waiting]).toEqual([[], { on: 'any_vault' }]);
    w.open.add('v-other');
    await scheduler.check();
    expect(w.started.map((s) => s.options.reach)).toEqual([{ kind: 'all' }]);
    scheduler.stop();
  });

  it('a change that keeps the timing keeps a run that waits; a new timing drops it', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    const { id: other } = await scheduler.create(setup({ name: 'Patch report' }));
    await pass(2 * HOUR);
    await scheduler.update(id, setup({ name: 'Nightly backup check' }));
    await scheduler.update(other, setup({ name: 'Patch report', timing: { kind: 'daily', hour: 9, minute: 30 } }));
    await scheduler.setPaused(id, false);
    w.open.add('v-home');
    await scheduler.check();
    expect(w.started.map((s) => [s.options.run?.scheduleId, s.options.run?.due])).toEqual([[id, at(2026, 12, 3, 9)]]);
    scheduler.stop();
  });

  it('runs only for the account that made it', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    w.signIn('user-2');
    expect(scheduler.list()).toEqual([]);
    await pass(2 * HOUR);
    expect(w.started).toEqual([]);
    w.signIn('user-1');
    await scheduler.check();
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it('does not run while paused, and resuming skips the times it was paused for', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await scheduler.setPaused(id, true);
    expect(scheduler.list()[0]).toMatchObject({ paused: true, nextRunAt: null });
    await pass(2 * DAY);
    expect(w.started).toEqual([]);
    await scheduler.setPaused(id, false);
    await scheduler.check();
    expect(w.started).toEqual([]);
    expect(scheduler.list()[0].nextRunAt).toBe(at(2026, 12, 5, 9));
    scheduler.stop();
  });
});

describe('the scheduled chats', () => {
  it('are kept across a restart, and a run time already run does not run again', async () => {
    const w = world();
    const first = await running(w);
    await first.create(setup());
    await pass(HOUR);
    first.stop();
    const second = await running(w);
    await second.check();
    expect(w.started).toHaveLength(1);
    expect(second.list().map((c) => c.name)).toEqual(['Backup check']);
    second.stop();
  });

  it('a change that keeps an every-so-many-hours timing keeps its run times, though the window sends it counted from now', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup({ timing: { kind: 'hours', every: 6, from: Date.now() } }));
    await pass(3 * HOUR);
    await scheduler.update(id, setup({ name: 'Renamed', timing: { kind: 'hours', every: 6, from: Date.now() } }));
    await pass(3 * HOUR);
    expect(w.started.map((s) => s.options.run?.due)).toEqual([at(2026, 12, 3, 14)]);
    expect(scheduler.list()[0]).toMatchObject({ name: 'Renamed', nextRunAt: at(2026, 12, 3, 20) });
    scheduler.stop();
  });

  it('change: the new timing counts from now, so a time already passed today does not run', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await scheduler.update(id, setup({ name: 'Morning check', timing: { kind: 'daily', hour: 7, minute: 0 } }));
    await scheduler.check();
    expect(w.started).toEqual([]);
    expect(scheduler.list()[0]).toMatchObject({ name: 'Morning check', nextRunAt: at(2026, 12, 4, 7) });
    scheduler.stop();
  });

  it('changes, pauses and removes only the one named', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id: first } = await scheduler.create(setup());
    const { id: second } = await scheduler.create(setup({ name: 'Patch report' }));
    await scheduler.update(second, setup({ name: 'Weekly patch report' }));
    await scheduler.setPaused(second, true);
    expect(scheduler.list().map((c) => [c.id, c.name, c.paused])).toEqual([[first, 'Backup check', false], [second, 'Weekly patch report', true]]);
    await scheduler.remove(second);
    expect(scheduler.list().map((c) => c.id)).toEqual([first]);
    await pass(2 * HOUR);
    expect(w.started.map((s) => s.options.run?.scheduleId)).toEqual([first]);
    scheduler.stop();
  });

  it('skips a damaged saved one and keeps the rest', async () => {
    const w = world();
    const first = await running(w);
    await first.create(setup());
    first.stop();
    await w.deps.store.save([...(w.saved() as never[]), { id: 'not-an-id' } as never]);
    const second = await running(w);
    expect(second.list().map((c) => c.name)).toEqual(['Backup check']);
    second.stop();
  });

  it('starts nothing once stopped', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    scheduler.stop();
    await pass(2 * HOUR);
    await scheduler.check();
    expect(w.started).toEqual([]);
  });

  it('can be removed, and then never runs', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await scheduler.remove(id);
    await pass(DAY);
    expect([scheduler.list(), w.started, w.saved()]).toEqual([[], [], []]);
    scheduler.stop();
  });

  it("refuses to change, pause, run or remove another account's scheduled chat", async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    w.signIn('user-2');
    const notFound = 'This scheduled chat was not found.';
    await expect(scheduler.update(id, setup())).rejects.toThrow(notFound);
    await expect(scheduler.setPaused(id, true)).rejects.toThrow(notFound);
    await expect(scheduler.runNow(id)).rejects.toThrow(notFound);
    await expect(scheduler.remove(id)).rejects.toThrow(notFound);
    w.signIn('user-1');
    expect(scheduler.list()).toHaveLength(1);
    scheduler.stop();
  });

  it('tells the window when they change or a run starts', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    expect(w.changed).toHaveBeenCalledTimes(1);
    await pass(HOUR);
    expect(w.changed).toHaveBeenCalledTimes(2);
    const { id } = scheduler.list()[0];
    await scheduler.runNow(id);
    expect(w.changed).toHaveBeenCalledTimes(3);
    await scheduler.remove(id);
    expect(w.changed).toHaveBeenCalledTimes(4);
    scheduler.stop();
  });

  it('tells the window once when a due run starts waiting, and again when it stops waiting', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    w.changed.mockClear();
    await pass(2 * HOUR);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    expect(w.changed).toHaveBeenCalledTimes(1);
    await pass(HOUR);
    expect(w.changed).toHaveBeenCalledTimes(1);
    w.open.add('v-home');
    await scheduler.check();
    expect(scheduler.list()[0].waiting).toBeNull();
    expect(w.changed).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it('tells the window when a run waits for something else', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    w.working.add(w.started[0].chatId);
    w.open.clear();
    await pass(DAY);
    expect(scheduler.list()[0].waiting?.on).toBe('previous_run');
    w.changed.mockClear();
    w.working.clear();
    await scheduler.check();
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    expect(w.changed).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });
});

describe('run now', () => {
  it('starts a run at once and keeps the next run time', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    const chatId = await scheduler.runNow(id);
    expect(w.started.map((s) => [s.chatId, s.options.run])).toEqual([[chatId, { scheduleId: id, due: at(2026, 12, 3, 8), late: false }]]);
    expect(scheduler.list()[0].nextRunAt).toBe(at(2026, 12, 3, 9));
    scheduler.stop();
  });

  it('runs a paused scheduled chat once, leaving it paused', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await scheduler.setPaused(id, true);
    await scheduler.runNow(id);
    expect([w.started.length, scheduler.list()[0].paused]).toEqual([1, true]);
    scheduler.stop();
  });

  it('says which vault to open when one it reaches is not open', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    w.open.clear();
    await expect(scheduler.runNow(id)).rejects.toThrow('Open Home first. This scheduled chat reaches it.');
    await scheduler.update(id, setup({ reach: { kind: 'chosen', vaults: [HOME, { id: 'v-work', name: 'Work' }] } }));
    await expect(scheduler.runNow(id)).rejects.toThrow('Open Home, Work first. This scheduled chat reaches them.');
    await scheduler.update(id, setup({ reach: { kind: 'all' } }));
    await expect(scheduler.runNow(id)).rejects.toThrow('Open a vault first.');
    expect(w.started).toEqual([]);
    scheduler.stop();
  });
});

describe('the paid plan', () => {
  it('never caches a stale answer when the viewer changes before the account notification arrives', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    vi.setSystemTime(Date.now() + HOUR);
    w.deps.plan.runsAllowed = async () => {
      w.signIn('user-2');
      return true;
    };
    await scheduler.check();
    w.signIn('user-1');
    w.deps.plan.runsAllowed = async () => false;
    await scheduler.check();
    expect(w.started).toEqual([]);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'plan' });
    scheduler.stop();
  });

  it('checks the new account independently when a previous plan answer arrives late', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    w.signIn('user-2');
    await scheduler.create(setup({ name: 'Other' }));
    w.signIn('user-1');
    vi.setSystemTime(Date.now() + HOUR);
    w.deps.plan.runsAllowed = vi.fn(async () => {
      w.signIn('user-2');
      scheduler.planChanged();
      return false;
    });
    await scheduler.check();
    expect(w.started).toEqual([]);
    w.deps.plan.runsAllowed = async () => true;
    await scheduler.check();
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it('invalidates an in-flight allowance when the plan changes for the same account', async () => {
    const w = world();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    w.deps.plan.runsAllowed = async () => {
      scheduler.planChanged();
      return true;
    };
    await expect(scheduler.runNow(id)).rejects.toThrow();
    expect(w.started).toEqual([]);
    scheduler.stop();
  });

  it('does not start runs while the plan is not paid; the scheduled chat is kept and runs once, late, on renewal', async () => {
    const w = world();
    w.plan.paid = false;
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await pass(3 * DAY);
    expect(w.started).toEqual([]);
    expect(scheduler.list().map((c) => [c.id, c.waiting])).toEqual([[id, { on: 'plan' }]]);
    w.plan.paid = true;
    await pass(PLAN_KEEP_MS);
    expect(w.started.map((s) => s.options.run)).toEqual([{ scheduleId: id, due: at(2026, 12, 5, 9), late: true }]);
    expect(scheduler.list()[0].waiting).toBeNull();
    scheduler.stop();
  });

  it('a run the plan refuses never says it waits for an unlock, even with its vault closed', async () => {
    const w = world();
    w.plan.paid = false;
    w.open.clear();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await pass(2 * HOUR);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'plan' });
    expect(w.unlock).toEqual([]);
    w.plan.paid = true;
    await pass(PLAN_KEEP_MS);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    expect(w.unlock).toEqual([`waits ${id.slice(0, 8)} Backup check {"on":"vaults","vaults":[{"id":"v-home","name":"Home"}]}`]);
    scheduler.stop();
  });

  it('stops runs when the plan ends, and the next renewal runs it again', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    expect(w.started).toHaveLength(1);
    w.plan.paid = false;
    await pass(2 * DAY);
    expect(w.started).toHaveLength(1);
    expect(scheduler.list()).toHaveLength(1);
    w.plan.paid = true;
    await pass(PLAN_KEEP_MS);
    expect(w.started).toHaveLength(2);
    scheduler.stop();
  });

  it('Run now is refused on a plan that does not run scheduled chats', async () => {
    const w = world();
    w.plan.paid = false;
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await expect(scheduler.runNow(id)).rejects.toThrow('Scheduled chats run on the Pro and Team plans. Upgrade to run this one.');
    expect(w.started).toEqual([]);
    scheduler.stop();
  });

  it('a plan check that fails refuses, and the run waits for the next check', async () => {
    const w = world();
    let failing = true;
    w.deps.plan.runsAllowed = async () => {
      if (failing) throw new Error('offline');
      return true;
    };
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await expect(scheduler.runNow(id)).rejects.toThrow('Pro and Team');
    await pass(HOUR);
    expect(w.started).toEqual([]);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'plan' });
    failing = false;
    await pass(MINUTE);
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it('asks the plan only when a run is due, and not while the last run still works', async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(59 * MINUTE);
    expect(w.plan.asked).toBe(0);
    await pass(MINUTE);
    expect(w.plan.asked).toBe(1);
    w.working.add(w.started[0].chatId);
    await pass(DAY);
    expect(w.plan.asked).toBe(1);
    expect(scheduler.list()[0].waiting?.on).toBe('previous_run');
    scheduler.stop();
  });

  it('asks the plan for a run waiting on an unlock only now and then, not at every check or chat event', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    expect(w.plan.asked).toBe(1);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    for (let i = 0; i < 10; i++) await scheduler.check();
    await pass(PLAN_KEEP_MS - MINUTE);
    expect(w.plan.asked).toBe(1);
    await pass(MINUTE);
    expect(w.plan.asked).toBe(2);
    w.open.add('v-home');
    await scheduler.check();
    expect(w.plan.asked).toBe(2);
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it('asks a plan that refused again at the next timed check, so a renewed plan runs within a minute', async () => {
    const w = world();
    w.plan.paid = false;
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    expect(w.plan.asked).toBe(1);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'plan' });
    w.plan.paid = true;
    await pass(MINUTE);
    expect(w.plan.asked).toBe(2);
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it('asks the plan again at the next due run once the app learns the plan may have changed', async () => {
    const w = world();
    w.open.clear();
    const scheduler = await running(w);
    await scheduler.create(setup());
    await pass(HOUR);
    expect(w.plan.asked).toBe(1);
    scheduler.planChanged();
    await scheduler.check();
    expect(w.plan.asked).toBe(2);
    await scheduler.check();
    expect(w.plan.asked).toBe(2);
    scheduler.stop();
  });

  it('asks the plan afresh for Run now', async () => {
    const w = world();
    w.plan.paid = false;
    w.open.clear();
    const scheduler = await running(w);
    const { id } = await scheduler.create(setup());
    await pass(HOUR);
    expect(w.plan.asked).toBe(1);
    w.plan.paid = true;
    w.open.add('v-home');
    await scheduler.runNow(id);
    expect(w.plan.asked).toBe(2);
    expect(w.started).toHaveLength(1);
    scheduler.stop();
  });

  it("a refusal for one account does not show on another account's scheduled chats", async () => {
    const w = world();
    const scheduler = await running(w);
    await scheduler.create(setup());
    w.signIn('user-2');
    await scheduler.create(setup({ name: 'Other' }));
    w.plan.paid = false;
    w.open.clear();
    await pass(2 * HOUR);
    expect(scheduler.list()[0].waiting).toEqual({ on: 'plan' });
    w.signIn('user-1');
    expect(scheduler.list()[0].waiting).toEqual({ on: 'vaults', vaults: [HOME] });
    scheduler.stop();
  });
});
