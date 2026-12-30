// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';
import { typed } from './open-saved-fake.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));

const { registerScheduledHandlers } = await import('../scheduled.js');
const { Scheduler } = await import('../../services/scheduled/scheduler.js');

const NOW = Date.UTC(2026, 11, 3, 13);

function setup(saving: { status: 'saved' | 'not_saved' | 'unreadable' } = { status: 'saved' }) {
  const open: Record<string, string> = { 'v-home': 'Home', 'v-office': 'Office' };
  const host = { typed, start: vi.fn(() => '2a1b2c3d-1111-4222-8333-444455556666'), send: vi.fn(async () => {}), fail: vi.fn(() => true), isWorking: vi.fn(() => false), firstEvent: async () => {} };
  let saved: unknown[] = [];
  let ids = 0;
  const scheduler = new Scheduler({
    store: {
      status: async () => saving.status,
      load: async () => saved,
      save: async (list) => void (saved = [...list]),
      startOver: async () => {
        if (saving.status === 'unreadable') saving.status = 'saved';
      },
    },
    host,
    now: () => NOW,
    newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
    viewer: () => 'user-1',
    vaults: { isOpen: (id) => id in open, anyOpen: () => Object.keys(open).length > 0 },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  const ipc = new FakeIpc();
  const fullAuto = { allowed: true };
  registerScheduledHandlers({ scheduler, openVaultName: (id) => open[id] ?? null, now: () => NOW, fullAutoAllowed: () => fullAuto.allowed }, ipc);
  return { ipc, host, open, scheduler, fullAuto };
}

const setupFields = {
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  model: null,
  approvalMode: 'ask_for_changes',
  reach: ['v-home'],
  timing: { kind: 'daily', hour: 9, minute: 0 },
};

type Listed = { scheduled: Array<{ id: string; name: string; reach: unknown; paused: boolean; approvalMode: string }> };

afterEach(() => vi.useRealTimers());

describe('scheduled chat IPC', () => {
  it('lists whether the scheduled chats are saved, and starts over when the saved ones cannot be read', async () => {
    const saving = { status: 'unreadable' as const } as { status: 'saved' | 'not_saved' | 'unreadable' };
    const { ipc, scheduler } = setup(saving);
    await scheduler.start();
    expect(((await ipc.invoke('scheduled_list')) as { saving: string }).saving).toBe('unreadable');
    await ipc.invoke('scheduled_start_over');
    expect(((await ipc.invoke('scheduled_list')) as { saving: string }).saving).toBe('saved');
  });

  it('while Full auto is locked, a scheduled chat already set to it can be renamed and keeps it, and none can be set to it', async () => {
    const { ipc, scheduler, fullAuto } = setup();
    await scheduler.start();
    const LOCKED = 'Full auto is locked. Allow it in Settings, Chats and agents.';
    const { scheduled: onFullAuto } = (await ipc.invoke('scheduled_create', { ...setupFields, approvalMode: 'full_auto' })) as { scheduled: { id: string } };
    const { scheduled: asking } = (await ipc.invoke('scheduled_create', setupFields)) as { scheduled: { id: string } };
    fullAuto.allowed = false;

    await ipc.invoke('scheduled_update', { ...setupFields, id: onFullAuto.id, name: 'Nightly backup check', approvalMode: 'full_auto' });
    await expect(ipc.invoke('scheduled_update', { ...setupFields, id: asking.id, approvalMode: 'full_auto' })).rejects.toThrow(LOCKED);
    await expect(ipc.invoke('scheduled_create', { ...setupFields, approvalMode: 'full_auto' })).rejects.toThrow(LOCKED);

    const { scheduled } = (await ipc.invoke('scheduled_list')) as Listed;
    expect(scheduled.map((c) => [c.name, c.approvalMode])).toEqual([['Nightly backup check', 'full_auto'], ['Backup check', 'ask_for_changes']]);
    scheduler.stop();
  });

  it('the user creates a scheduled chat in the app with no question, and it is listed', async () => {
    const { ipc, scheduler } = setup();
    await scheduler.start();
    const { scheduled } = (await ipc.invoke('scheduled_create', setupFields)) as { scheduled: { id: string; name: string } };
    expect(scheduled.name).toBe('Backup check');
    const listed = (await ipc.invoke('scheduled_list')) as Listed;
    expect(listed.scheduled.map((c) => [c.id, c.name, c.approvalMode, c.reach])).toEqual([
      [scheduled.id, 'Backup check', 'ask_for_changes', { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] }],
    ]);
    scheduler.stop();
  });

  it('creates and changes a scheduled chat at the effort the user picks, and saves it', async () => {
    const { ipc, scheduler } = setup();
    await scheduler.start();
    const { scheduled } = (await ipc.invoke('scheduled_create', { ...setupFields, effort: 'xhigh' })) as { scheduled: { id: string; effort: string | null } };
    expect(scheduled.effort).toBe('xhigh');
    const changed = (await ipc.invoke('scheduled_update', { ...setupFields, id: scheduled.id, provider: 'codex', effort: 'low' })) as { scheduled: { effort: string | null } };
    expect(changed.scheduled.effort).toBe('low');
    const again = (await ipc.invoke('scheduled_update', { ...setupFields, id: scheduled.id, effort: null })) as { scheduled: { effort: string | null } };
    expect(again.scheduled.effort).toBeNull();
    await expect(ipc.invoke('scheduled_create', { ...setupFields, effort: 'ultra' })).rejects.toThrow('That effort is not offered.');
    scheduler.stop();
  });

  it('refuses a setup that is not complete, with a message for the user', async () => {
    const { ipc } = setup();
    await expect(ipc.invoke('scheduled_create', { ...setupFields, instructions: '' })).rejects.toThrow('Say what the scheduled chat should do.');
    await expect(ipc.invoke('scheduled_create', { ...setupFields, reach: ['v-gone'] })).rejects.toThrow('That vault is not open.');
  });

  it('changes, pauses, runs and removes a scheduled chat', async () => {
    const { ipc, host, scheduler } = setup();
    await scheduler.start();
    const { scheduled } = (await ipc.invoke('scheduled_create', setupFields)) as { scheduled: { id: string } };
    const id = scheduled.id;
    await ipc.invoke('scheduled_update', { ...setupFields, id, name: 'Nightly check', reach: 'all' });
    await ipc.invoke('scheduled_set_paused', { id, paused: true });
    expect(((await ipc.invoke('scheduled_list')) as Listed).scheduled.map((c) => [c.name, c.paused, c.reach])).toEqual([['Nightly check', true, { kind: 'all' }]]);
    expect(await ipc.invoke('scheduled_run_now', { id })).toEqual({ chatId: '2a1b2c3d-1111-4222-8333-444455556666' });
    expect(host.start).toHaveBeenCalledTimes(1);
    await ipc.invoke('scheduled_delete', { id });
    expect(((await ipc.invoke('scheduled_list')) as Listed).scheduled).toEqual([]);
    scheduler.stop();
  });

  it('keeps a chosen vault that is not open now when the scheduled chat changes', async () => {
    const { ipc, open, scheduler } = setup();
    await scheduler.start();
    const { scheduled } = (await ipc.invoke('scheduled_create', { ...setupFields, reach: ['v-home', 'v-office'] })) as { scheduled: { id: string } };
    delete open['v-office'];
    await ipc.invoke('scheduled_update', { ...setupFields, id: scheduled.id, name: 'Renamed', reach: ['v-home', 'v-office'] });
    expect(((await ipc.invoke('scheduled_list')) as Listed).scheduled[0].reach).toEqual({
      kind: 'chosen',
      vaults: [{ id: 'v-home', name: 'Home' }, { id: 'v-office', name: 'Office' }],
    });
    scheduler.stop();
  });

  it.each(['scheduled_update', 'scheduled_delete', 'scheduled_set_paused', 'scheduled_run_now'])('%s needs a scheduled chat named', async (channel) => {
    const { ipc } = setup();
    await expect(ipc.invoke(channel, { ...setupFields, paused: true })).rejects.toThrow('No scheduled chat was named.');
  });

  it('needs pause or resume said plainly', async () => {
    const { ipc } = setup();
    await expect(ipc.invoke('scheduled_set_paused', { id: 'x', paused: 'yes' })).rejects.toThrow('Say whether to pause the scheduled chat.');
  });
});
