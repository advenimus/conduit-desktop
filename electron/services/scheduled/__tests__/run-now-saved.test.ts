// @vitest-environment node
// "Run now" hands the window the run's chat to open. The window opens a chat by reading its saved
// record, and a chat is saved with its first event, which a provider publishes only after it started.
// So "Run now" must settle once the run has said its first thing, and say why when it never will.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Scheduler, type SchedulerDeps } from '../scheduler.js';
import { ChatHost, type ProviderChat } from '../../chats/chat-host.js';
import { chatRecorder } from '../../chats/chat-recorder.js';
import { createSavedChats } from '../../chats/saved-chats.js';
import type { ChatEvent } from '../../chats/chat-events.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const OWNER = 'user-1';
const START_MS = 150;

/** Starts its provider before it says anything, as Claude Code and Codex do. */
class SlowStartChat implements ProviderChat {
  running = false;
  constructor(private readonly emit: (e: ChatEvent) => void, private readonly startFails: boolean) {}
  async send(text: string) {
    await new Promise((resolve) => setTimeout(resolve, START_MS));
    if (this.startFails) throw new Error('Claude Code is not installed on this computer.');
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {}
  close() {}
}

let dir: string;

function build(startFails = false) {
  const store = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => Date.now() });
  const recorder = chatRecorder({ store: () => store, ownerId: () => OWNER, scrub: () => null, now: () => Date.now() });
  let n = 0;
  const host = new ChatHost(
    { claude: (_id, emit) => new SlowStartChat(emit, startFails) },
    (envelope) => recorder.record(envelope),
    () => `0000000${++n}-0000-4000-8000-000000000000`.slice(-36),
    recorder.started,
  );
  let saved: unknown[] = [];
  const deps: SchedulerDeps = {
    store: { status: async () => 'saved', load: async () => structuredClone(saved), save: async (list) => void (saved = structuredClone(list) as unknown[]), startOver: async () => {} },
    host,
    now: () => Date.now(),
    newId: () => '11111111-1111-4222-8333-444455556666',
    viewer: () => OWNER,
    vaults: { isOpen: () => true, anyOpen: () => true },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  };
  return { scheduler: new Scheduler(deps), store, host };
}

const setup = {
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude' as const,
  model: null,
  effort: null,
  approvalMode: 'full_auto' as const,
  reach: { kind: 'chosen' as const, vaults: [{ id: 'v-home', name: 'Home' }] },
  memoryOff: false,
  timing: { kind: 'daily' as const, hour: 9, minute: 0 },
};

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-run-now-')), 'saved');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function expectFailedRun(store: ReturnType<typeof build>['store'], scheduleId: string) {
  await vi.waitFor(async () => expect((await store.list(OWNER)).chats).toHaveLength(1));
  const [run] = (await store.list(OWNER)).chats;
  expect(run).toMatchObject({ scheduleId, failed: true });
  const saved = await store.read(run!.header.chatId, OWNER);
  expect(saved?.events.at(-1)).toEqual({ type: 'ended', message: 'Claude Code is not installed on this computer.' });
}

describe('a timed run that could not start', () => {
  it('is kept as a failed run of its scheduled chat, with the reason, like a run that failed later', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 3, 8, 59).getTime());
      const { scheduler, store, host } = build(true);
      await scheduler.start();
      const { id } = await scheduler.create(setup);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      await vi.advanceTimersByTimeAsync(START_MS);
      vi.useRealTimers();
      await expectFailedRun(store, id);
      expect(host.openChats()).toEqual([]);
      scheduler.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Run now', () => {
  it('settles once the run is saved, so the window can open it', async () => {
    const { scheduler, store } = build();
    await scheduler.start();
    const { id } = await scheduler.create(setup);
    const chatId = await scheduler.runNow(id);
    const run = await store.read(chatId, OWNER);
    const types = run?.events.map((e) => e.type);
    expect(types).toContain('scheduled_run');
    expect(types).toContain('user_message');
  });

  it('refuses with the reason when the run could not start, and the run is kept as failed with that reason', async () => {
    const { scheduler, store } = build(true);
    await scheduler.start();
    const { id } = await scheduler.create(setup);
    await expect(scheduler.runNow(id)).rejects.toThrow('Claude Code is not installed on this computer.');
    await expectFailedRun(store, id);
  });

  it('closes a run that could not start, so it holds nothing open', async () => {
    const { scheduler, host } = build(true);
    await scheduler.start();
    const { id } = await scheduler.create(setup);
    await expect(scheduler.runNow(id)).rejects.toThrow('Claude Code is not installed on this computer.');
    expect(host.openChats()).toEqual([]);
  });
});
