// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Scheduler } from '../../services/scheduled/scheduler.js';
import { scheduledInput } from '../../services/scheduled/scheduled-chat.js';
import { RemoteChatNotFound } from '../../services/remote/remote-chats.js';
import { createRemoteScheduled } from '../remote-scheduled.js';
import { typed } from './open-saved-fake.js';

const NOW = Date.UTC(2026, 11, 3, 13);
const RUN_CHAT = '2a1b2c3d-1111-4222-8333-444455556666';

function setup(opts: { plan?: boolean } = {}) {
  const open: Record<string, string> = { 'v-home': 'Home' };
  const viewer = { id: 'user-1' as string | null };
  const host = { typed, start: vi.fn(() => RUN_CHAT), send: vi.fn(async () => {}), fail: vi.fn(() => true), isWorking: vi.fn(() => false), firstEvent: async () => {} };
  let saved: unknown[] = [];
  let ids = 0;
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => saved, save: async (list) => void (saved = [...list]), startOver: async () => {} },
    host,
    now: () => NOW,
    newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
    viewer: () => viewer.id,
    vaults: { isOpen: (id) => id in open, anyOpen: () => Object.keys(open).length > 0 },
    changed: () => {},
    plan: { runsAllowed: async () => opts.plan ?? true },
  });
  const remote = createRemoteScheduled({ scheduler, scrub: () => (text) => text.replaceAll('hunter2', '[secret]') });
  const create = (name: string, instructions = 'Check the backups on nas-01.', reach: unknown = ['v-home']) =>
    scheduler.create(
      scheduledInput({ name, instructions, provider: 'claude', model: null, approvalMode: 'ask', reach, timing: { kind: 'daily', hour: 9, minute: 0 } }, (id) => open[id] ?? null, NOW, true),
    );
  return { scheduler, remote, host, open, viewer, create };
}

describe('scheduled chats a paired phone reaches', () => {
  it("lists the account's scheduled chats, their text scrubbed of secrets", async () => {
    const s = setup();
    const made = await s.create('Nightly hunter2', 'Log in with hunter2 and check.');
    s.viewer.id = 'user-2';
    await s.create('Theirs');
    s.viewer.id = 'user-1';
    const listed = await s.remote.list();
    expect(listed).toEqual([
      {
        id: made.id,
        name: 'Nightly [secret]',
        instructions: 'Log in with [secret] and check.',
        provider: 'claude',
        model: null,
        effort: null,
        approvalMode: 'ask',
        reach: { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] },
        timing: { kind: 'daily', hour: 9, minute: 0 },
        paused: false,
        createdAt: NOW,
        nextRunAt: made.nextRunAt,
        waiting: null,
        lastRunChatId: null,
      },
    ]);
    s.scheduler.stop();
  });

  it('lists the model and effort each run starts on, null for the provider default', async () => {
    const s = setup();
    const made = await s.create('Nightly');
    const { name, instructions, provider, approvalMode, reach, memoryOff, timing } = made;
    await s.scheduler.update(made.id, { name, instructions, provider, model: 'opus', effort: 'high', approvalMode, reach, memoryOff, timing });
    await s.create('Defaults');
    expect((await s.remote.list()).map((c) => [c.name, c.model, c.effort])).toEqual([['Nightly', 'opus', 'high'], ['Defaults', null, null]]);
    s.scheduler.stop();
  });

  it('pauses and resumes a scheduled chat through the scheduler', async () => {
    const s = setup();
    await s.create('Weekly');
    const made = await s.create('Nightly');
    expect(await s.remote.setPaused(made.id, true)).toMatchObject({ id: made.id, paused: true, nextRunAt: null });
    expect((await s.remote.setPaused(made.id, false)).paused).toBe(false);
    s.scheduler.stop();
  });

  it('runs one now as Run now at the desktop does, and the run is a chat', async () => {
    const s = setup();
    const made = await s.create('Nightly');
    expect(await s.remote.runNow(made.id)).toBe(RUN_CHAT);
    expect(s.host.start).toHaveBeenCalledWith('claude', expect.objectContaining({ approvalMode: 'ask', run: expect.objectContaining({ scheduleId: made.id }) }));
    expect(s.host.send).toHaveBeenCalledWith(RUN_CHAT, expect.objectContaining({ text: 'Check the backups on nas-01.' }));
    s.scheduler.stop();
  });

  it('starts no run on a plan without scheduled chats, or while a vault it reaches is locked', async () => {
    const free = setup({ plan: false });
    const one = await free.create('Nightly');
    await expect(free.remote.runNow(one.id)).rejects.toThrow('Scheduled chats run on the Pro and Team plans. Upgrade to run this one.');
    expect(free.host.start).not.toHaveBeenCalled();
    free.scheduler.stop();
    const locked = setup();
    const two = await locked.create('Nightly');
    delete locked.open['v-home'];
    await expect(locked.remote.runNow(two.id)).rejects.toThrow('Open Home first. This scheduled chat reaches it.');
    expect(locked.host.start).not.toHaveBeenCalled();
    locked.scheduler.stop();
  });

  it("never pauses or runs another account's scheduled chat, or one that is not there", async () => {
    const s = setup();
    s.viewer.id = 'user-2';
    const theirs = await s.create('Theirs');
    s.viewer.id = 'user-1';
    await s.create('Mine');
    for (const id of [theirs.id, 'no-such-schedule']) {
      await expect(s.remote.setPaused(id, true)).rejects.toThrow(new RemoteChatNotFound('This scheduled chat was not found.'));
      await expect(s.remote.setPaused(id, true)).rejects.toBeInstanceOf(RemoteChatNotFound);
      await expect(s.remote.runNow(id)).rejects.toBeInstanceOf(RemoteChatNotFound);
    }
    expect(s.host.start).not.toHaveBeenCalled();
    s.viewer.id = 'user-2';
    expect((await s.remote.list())[0].paused).toBe(false);
    s.scheduler.stop();
  });
});
