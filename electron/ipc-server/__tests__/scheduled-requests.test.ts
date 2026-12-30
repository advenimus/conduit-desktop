// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleScheduledRequest, previewScheduledRequest, type ScheduledRequestDeps } from '../handlers/scheduled.js';
import { Scheduler } from '../../services/scheduled/scheduler.js';
import type { VaultReach } from '../../services/chats/vault-reach.js';
import { typed } from '../../ipc/__tests__/open-saved-fake.js';

const NOW = Date.UTC(2026, 11, 3, 13);
const schedulers: Array<{ stop(): void }> = [];
afterEach(() => schedulers.splice(0).forEach((s) => s.stop()));

function setup(reach: VaultReach | null = null) {
  const open = [
    { id: 'v-home', name: 'Home' },
    { id: 'v-office', name: 'Office' },
  ];
  let ids = 0;
  const clock = { now: NOW };
  const start = vi.fn(() => 'chat-1');
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
    host: { typed, start, send: vi.fn(async () => {}), fail: () => true, isWorking: () => false, firstEvent: async () => {} },
    now: () => clock.now,
    newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
    viewer: () => 'user-1',
    vaults: { isOpen: (id) => open.some((v) => v.id === id), anyOpen: () => open.length > 0 },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  schedulers.push(scheduler);
  const fullAuto = { allowed: true };
  const deps: ScheduledRequestDeps = { scheduler, openVaults: () => open, reach, now: () => NOW, fullAutoAllowed: () => fullAuto.allowed };
  const send = (type: string, payload: Record<string, unknown> = {}) => handleScheduledRequest({ type, payload }, deps);
  return { scheduler, send, open, deps, clock, start, fullAuto };
}

const NEW_SETUP_OFF = { memoryOff: true } as const;

const NEW = {
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  approval_mode: 'ask_for_changes',
  vaults: ['Home'],
  timing: { kind: 'daily', hour: 9, minute: 0 },
};

describe('scheduled chats an agent sets up, once the user allowed it', () => {
  it('creates the scheduled chat the agent described and answers with it', async () => {
    const { send, scheduler } = setup();
    const answer = await send('ScheduledChatCreate', NEW);
    expect(answer.type).toBe('Success');
    const [made] = scheduler.list();
    expect([made.name, made.instructions, made.provider, made.model, made.approvalMode, made.reach, made.timing, made.paused]).toEqual([
      'Backup check', 'Check the backups on nas-01.', 'claude', null, 'ask_for_changes',
      { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] }, { kind: 'daily', hour: 9, minute: 0 }, false,
    ]);
    expect(answer.payload).toEqual({
      scheduled_chat: {
        id: made.id,
        name: 'Backup check',
        instructions: 'Check the backups on nas-01.',
        provider: 'claude',
        model: null,
        effort: null,
        approval_mode: 'ask_for_changes',
        vaults: [{ id: 'v-home', name: 'Home' }],
        timing: { kind: 'daily', hour: 9, minute: 0 },
        paused: false,
        next_run_at: new Date(made.nextRunAt as number).toISOString(),
        waiting: null,
      },
    });
  });

  it('checks the vaults again when it runs, against the vaults open now and the asking chat\'s reach', async () => {
    const onlyHome: VaultReach = { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] };
    const inChat = setup(onlyHome);
    expect((await inChat.send('ScheduledChatCreate', { ...NEW, vaults: ['Office'] })).payload).toMatchObject({ code: 'VAULT_OUT_OF_REACH' });
    expect((await inChat.send('ScheduledChatCreate', { ...NEW, vaults: 'all' })).payload).toMatchObject({ code: 'VAULT_OUT_OF_REACH' });
    const closed = setup();
    closed.open.splice(0, 1);
    expect((await closed.send('ScheduledChatCreate', NEW)).payload).toMatchObject({ code: 'VAULT_NOT_OPEN' });
    expect([inChat.scheduler.list(), closed.scheduler.list()]).toEqual([[], []]);
  });

  it('cannot set a scheduled chat to Full auto while it is locked, and the user is not asked about it; one already set to it can still change', async () => {
    const { send, scheduler, deps, fullAuto } = setup();
    const LOCKED = { code: 'INVALID_ARGUMENT', message: 'Full auto is locked. Allow it in Settings, Chats and agents.' };
    await send('ScheduledChatCreate', { ...NEW, approval_mode: 'full_auto' });
    await send('ScheduledChatCreate', { ...NEW, name: 'Disk check' });
    const [onFullAuto, asking] = scheduler.list();
    fullAuto.allowed = false;

    const create = { type: 'ScheduledChatCreate', payload: { ...NEW, approval_mode: 'full_auto' } };
    const change = { type: 'ScheduledChatUpdate', payload: { scheduled_chat_id: asking.id, approval_mode: 'full_auto' } };
    for (const request of [create, change]) {
      expect(previewScheduledRequest(request, deps)).toEqual({ refused: { type: 'Error', payload: LOCKED } });
      expect((await handleScheduledRequest(request, deps)).payload).toEqual(LOCKED);
    }
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: onFullAuto.id, name: 'Nightly backup check' })).type).toBe('Success');
    expect(scheduler.list().map((c) => [c.name, c.approvalMode])).toEqual([['Nightly backup check', 'full_auto'], ['Disk check', 'ask_for_changes']]);
  });

  it('refuses a new scheduled chat that leaves out its vaults or is not complete, saying what is missing', async () => {
    const { send, scheduler } = setup();
    const { vaults: _left, ...noVaults } = NEW;
    expect((await send('ScheduledChatCreate', noVaults)).payload).toEqual({
      code: 'INVALID_ARGUMENT',
      message: 'Say which vaults its runs can use in vaults: "all", or open vaults\' ids or names.',
    });
    expect((await send('ScheduledChatCreate', { ...NEW, name: ' ' })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'Name the scheduled chat.' });
    expect((await send('ScheduledChatCreate', { ...NEW, approval_mode: 'yolo' })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'That is not an approval mode.' });
    expect((await send('ScheduledChatCreate', { ...NEW, timing: { kind: 'daily', hour: 25, minute: 0 } })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'Say when the scheduled chat runs.' });
    expect(scheduler.list()).toEqual([]);
  });

  it('creates one that reaches every open vault, on a model the agent names', async () => {
    const { send, scheduler } = setup();
    await send('ScheduledChatCreate', { ...NEW, vaults: 'all', model: 'claude-haiku', provider: 'codex' });
    expect(scheduler.list().map((c) => [c.reach, c.model, c.provider])).toEqual([[{ kind: 'all' }, 'claude-haiku', 'codex']]);
  });

  it('lists the signed-in account\'s scheduled chats as an agent reads them', async () => {
    const { send } = setup();
    expect((await send('ScheduledChatList')).payload).toEqual({ scheduled_chats: [] });
    await send('ScheduledChatCreate', { ...NEW, vaults: 'all' });
    const { scheduled_chats: listed } = (await send('ScheduledChatList')).payload as { scheduled_chats: Array<Record<string, unknown>> };
    expect(listed.map((c) => [c.name, c.vaults, c.approval_mode])).toEqual([['Backup check', 'all', 'ask_for_changes']]);
  });

  it('answers that scheduled chats are not ready before the scheduler starts', async () => {
    const { deps } = setup();
    expect((await handleScheduledRequest({ type: 'ScheduledChatList' }, { ...deps, scheduler: null })).payload).toEqual({
      code: 'NOT_READY',
      message: 'Scheduled chats are not ready yet. Try again in a moment.',
    });
  });

  async function withOne(reach: VaultReach | null = null, over: Record<string, unknown> = {}) {
    const at = setup(reach);
    await at.send('ScheduledChatCreate', { ...NEW, ...over });
    const [chat] = at.scheduler.list();
    return { ...at, id: chat.id };
  }

  it('changes only the fields the agent gives, and keeps the rest', async () => {
    const { send, scheduler, id } = await withOne(null, { vaults: ['Home', 'Office'] });
    const answer = await send('ScheduledChatUpdate', { scheduled_chat_id: id, approval_mode: 'full_auto', timing: { kind: 'weekly', weekday: 1, hour: 8, minute: 15 } });
    expect(answer.payload).toMatchObject({ scheduled_chat: { id, approval_mode: 'full_auto', name: 'Backup check' } });
    const [chat] = scheduler.list();
    expect([chat.name, chat.instructions, chat.approvalMode, chat.timing, chat.reach]).toEqual([
      'Backup check', 'Check the backups on nas-01.', 'full_auto', { kind: 'weekly', weekday: 1, hour: 8, minute: 15 },
      { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }, { id: 'v-office', name: 'Office' }] },
    ]);
  });

  it('keeps an hours schedule counting from when it was set when the timing is not changed', async () => {
    let now = NOW;
    const { send, scheduler, id, deps } = await withOne(null, { timing: { kind: 'hours', every: 6 } });
    now += 60_000;
    await handleScheduledRequest({ type: 'ScheduledChatUpdate', payload: { scheduled_chat_id: id, name: 'Renamed' } }, { ...deps, now: () => now });
    expect(scheduler.list()[0].timing).toEqual({ kind: 'hours', every: 6, from: NOW });
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, model: null });
    expect(scheduler.list()[0].name).toBe('Renamed');
  });

  it('keeps a vault the scheduled chat already reaches while it is not open, and checks newly named vaults', async () => {
    const onlyHome: VaultReach = { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] };
    const { send, scheduler, id, open } = await withOne(onlyHome);
    open.splice(0, 1);
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, name: 'Renamed' })).type).toBe('Success');
    expect([scheduler.list()[0].name, scheduler.list()[0].reach]).toEqual(['Renamed', { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] }]);
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, vaults: ['Office'] })).payload).toMatchObject({ code: 'VAULT_OUT_OF_REACH' });
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, vaults: 'all' })).payload).toMatchObject({ code: 'VAULT_OUT_OF_REACH' });
    expect(scheduler.list()[0].reach).toEqual({ kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] });
  });

  it('pauses an overdue run atomically when an edit also makes its vault available', async () => {
    const { scheduler, id, send, clock, open, start } = await withOne(null, { timing: { kind: 'hours', every: 1 } });
    open.shift();
    clock.now += 3_600_000;
    await scheduler.check();
    expect(scheduler.list()[0].waiting?.on).toBe('vaults');
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, vaults: ['Office'], paused: true })).payload)
      .toMatchObject({ scheduled_chat: { paused: true, vaults: [{ name: 'Office' }] } });
    expect(start).not.toHaveBeenCalled();
  });

  it('keeps other vaults’ schedules out of a limited chat, including changes by id', async () => {
    const { send, deps, scheduler } = setup();
    await send('ScheduledChatCreate', NEW);
    await send('ScheduledChatCreate', { ...NEW, vaults: ['Office'] });
    await send('ScheduledChatCreate', { ...NEW, vaults: 'all' });
    const limited: ScheduledRequestDeps = { ...deps, reach: { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] } };
    const [home, ...others] = scheduler.list();
    expect((await handleScheduledRequest({ type: 'ScheduledChatList' }, limited)).payload)
      .toMatchObject({ scheduled_chats: [{ id: home.id }] });
    for (const other of others) {
      for (const type of ['ScheduledChatUpdate', 'ScheduledChatDelete']) {
        const payload = { scheduled_chat_id: other.id, paused: true };
        expect(previewScheduledRequest({ type, payload }, limited)).toHaveProperty('refused');
        expect((await handleScheduledRequest({ type, payload }, limited)).payload).toMatchObject({ code: 'NOT_FOUND' });
      }
    }
  });

  it('pauses and resumes a scheduled chat', async () => {
    const { send, scheduler, id } = await withOne();
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, paused: true })).payload).toMatchObject({ scheduled_chat: { paused: true, next_run_at: null } });
    expect(scheduler.list()[0].paused).toBe(true);
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, paused: false, name: 'Back on' });
    expect([scheduler.list()[0].paused, scheduler.list()[0].name]).toEqual([false, 'Back on']);
  });

  it('refuses a change that changes nothing, names no scheduled chat, or is not complete', async () => {
    const { send, scheduler, id } = await withOne();
    const before = scheduler.list();
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'Say what to change.' });
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, paused: 'yes' })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'paused must be true or false.' });
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, name: '' })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'Name the scheduled chat.' });
    expect((await send('ScheduledChatUpdate', { name: 'x' })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'Name the scheduled chat by its id, as scheduled_chat_list shows it.' });
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: 'nope', name: 'x' })).payload).toEqual({ code: 'NOT_FOUND', message: 'No scheduled chat has the id "nope". scheduled_chat_list shows them.' });
    expect(scheduler.list()).toEqual(before);
  });

  it('keeps each closed vault under its own name', async () => {
    const { send, scheduler, id, open } = await withOne(null, { vaults: ['Home', 'Office'] });
    open.splice(0, 2);
    expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, name: 'Renamed' })).type).toBe('Success');
    expect(scheduler.list()[0].reach).toEqual({ kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }, { id: 'v-office', name: 'Office' }] });
  });

  it('keeps a paused scheduled chat paused and its model when other parts change', async () => {
    const { send, scheduler, id } = await withOne(null, { model: 'opus' });
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, paused: true });
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, name: 'Renamed' });
    const [chat] = scheduler.list();
    expect([chat.name, chat.paused, chat.model]).toEqual(['Renamed', true, 'opus']);
  });

  it('keeps the effort the user set in the app when the agent changes other parts, and shows it to the agent', async () => {
    const { send, scheduler, id } = await withOne();
    const { name, instructions, provider, model, approvalMode, reach, memoryOff, timing } = scheduler.list()[0];
    await scheduler.update(id, { name, instructions, provider, model, effort: 'high', approvalMode, reach, memoryOff, timing });
    const answer = await send('ScheduledChatUpdate', { scheduled_chat_id: id, name: 'Renamed', provider: 'codex' });
    expect(scheduler.list().map((c) => [c.name, c.provider, c.effort])).toEqual([['Renamed', 'codex', 'high']]);
    expect(answer.payload).toMatchObject({ scheduled_chat: { effort: 'high' } });
  });

  it('sets the effort the agent names, and null goes back to the provider default', async () => {
    const { send, scheduler, id } = await withOne(null, { effort: 'max' });
    expect(scheduler.list()[0].effort).toBe('max');
    const listed = (await send('ScheduledChatList')).payload as { scheduled_chats: Array<Record<string, unknown>> };
    expect(listed.scheduled_chats[0].effort).toBe('max');
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, effort: 'low' });
    expect(scheduler.list()[0].effort).toBe('low');
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, effort: null });
    expect(scheduler.list()[0].effort).toBeNull();
  });

  it('refuses an effort that is not a level, and changes nothing', async () => {
    const { send, scheduler, id } = await withOne(null, { effort: 'high' });
    for (const effort of ['extreme', 7, '']) {
      expect((await send('ScheduledChatUpdate', { scheduled_chat_id: id, effort })).payload).toEqual({ code: 'INVALID_ARGUMENT', message: 'That effort is not offered.' });
    }
    expect((await send('ScheduledChatCreate', { ...NEW, effort: 'turbo' })).payload).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(scheduler.list().map((c) => c.effort)).toEqual(['high']);
  });

  it('reads only an id of the length Conduit gives, and answers unknown requests as such', async () => {
    const { send } = await withOne();
    const byId = (scheduled_chat_id: string) => send('ScheduledChatDelete', { scheduled_chat_id }).then((a) => (a.payload as { code: string }).code);
    expect(await byId('')).toBe('INVALID_ARGUMENT');
    expect(await byId('x'.repeat(101))).toBe('INVALID_ARGUMENT');
    expect(await byId('x'.repeat(100))).toBe('NOT_FOUND');
    expect((await send('ScheduledChatRunNow', {})).payload).toEqual({ code: 'UNKNOWN_REQUEST', message: 'Unknown request type: ScheduledChatRunNow' });
  });

  it('deletes a scheduled chat', async () => {
    const { send, scheduler, id } = await withOne();
    expect((await send('ScheduledChatDelete', { scheduled_chat_id: id })).payload).toEqual({ deleted_id: id });
    expect(scheduler.list()).toEqual([]);
    expect((await send('ScheduledChatDelete', { scheduled_chat_id: id })).payload).toMatchObject({ code: 'NOT_FOUND' });
    expect((await send('ScheduledChatDelete', {})).payload).toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('what a question about an agent\'s scheduled chat call shows, before anything changes', () => {
  async function withOne(over: Record<string, unknown> = {}) {
    const at = setup();
    await at.send('ScheduledChatCreate', { ...NEW, ...over });
    return { ...at, id: at.scheduler.list()[0].id };
  }
  const preview = (deps: ScheduledRequestDeps, type: string, payload: Record<string, unknown> = {}) => previewScheduledRequest({ type, payload }, deps);
  const base = {
    current_name: 'Backup check',
    name: 'Backup check', instructions: 'Check the backups on nas-01.', provider: 'claude', model: null, effort: null, approval_mode: 'ask_for_changes',
    vaults: { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] }, timing: { kind: 'daily', hour: 9, minute: 0 }, paused: false,
  };

  it('shows a new scheduled chat as it would be made', () => {
    const { deps, scheduler } = setup();
    expect(preview(deps, 'ScheduledChatCreate', { ...NEW, approval_mode: 'full_auto' })).toEqual({ ok: { ...base, current_name: null, approval_mode: 'full_auto', action: 'create', changes: [] } });
    expect(scheduler.list()).toEqual([]);
  });

  it('shows a change as the scheduled chat would be after it, with the parts it changes', async () => {
    const { deps, id, scheduler } = await withOne();
    expect(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, approval_mode: 'full_auto', vaults: 'all', name: 'Backup check' })).toEqual({
      ok: { ...base, approval_mode: 'full_auto', vaults: { kind: 'all' }, action: 'change', changes: ['approval_mode', 'vaults'] },
    });
    expect(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, timing: { kind: 'weekly', weekday: 2, hour: 9, minute: 0 }, paused: true })).toMatchObject({
      ok: { action: 'change', paused: true, changes: ['timing', 'paused'] },
    });
    expect(scheduler.list()[0].approvalMode).toBe('ask_for_changes');
  });

  it('marks each part a change changes, one at a time', async () => {
    const { deps, id } = await withOne();
    const changed = (payload: Record<string, unknown>) => {
      const shown = preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, ...payload });
      return 'ok' in shown ? [shown.ok?.action, shown.ok?.changes] : shown;
    };
    expect(changed({ name: 'Other' })).toEqual(['change', ['name']]);
    expect(changed({ instructions: 'Other.' })).toEqual(['change', ['instructions']]);
    expect(changed({ provider: 'codex' })).toEqual(['change', ['provider']]);
    expect(changed({ model: 'opus' })).toEqual(['change', ['model']]);
    expect(changed({ effort: 'max' })).toEqual(['change', ['effort']]);
  });

  it('shows pausing and resuming as such', async () => {
    const { deps, id, send } = await withOne();
    expect(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, paused: true })).toEqual({ ok: { ...base, paused: true, action: 'pause', changes: ['paused'] } });
    await send('ScheduledChatUpdate', { scheduled_chat_id: id, paused: true });
    expect(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, paused: false })).toEqual({ ok: { ...base, paused: false, action: 'resume', changes: ['paused'] } });
    expect(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: id, paused: true })).toEqual({ ok: { ...base, paused: true, action: 'change', changes: [] } });
  });

  it('shows the scheduled chat a delete removes', async () => {
    const { deps, id } = await withOne();
    expect(preview(deps, 'ScheduledChatDelete', { scheduled_chat_id: id })).toEqual({ ok: { ...base, action: 'delete', changes: [] } });
  });

  it('shows nothing for a list, and refuses what would be refused, so the user is never asked about it', async () => {
    const { deps } = await withOne();
    expect(preview(deps, 'ScheduledChatList')).toEqual({ ok: null });
    const refusal = (r: ReturnType<typeof previewScheduledRequest>) => ('refused' in r ? r.refused.payload : r);
    expect(refusal(preview(deps, 'ScheduledChatCreate', { ...NEW, vaults: ['Clinic'] }))).toMatchObject({ code: 'VAULT_NOT_OPEN' });
    expect(refusal(preview(deps, 'ScheduledChatCreate', { ...NEW, name: '' }))).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(refusal(preview(deps, 'ScheduledChatUpdate', { scheduled_chat_id: 'nope', name: 'x' }))).toMatchObject({ code: 'NOT_FOUND' });
    expect(refusal(preview(deps, 'ScheduledChatDelete', {}))).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(refusal(previewScheduledRequest({ type: 'ScheduledChatList' }, { ...deps, scheduler: null }))).toMatchObject({ code: 'NOT_READY' });
  });
});

describe('the memory off choice of a scheduled chat', () => {
  it('is never changed by an agent: an update keeps it, and an agent\'s new scheduled chat uses memory', async () => {
    const { send, scheduler } = setup();
    expect((await send('ScheduledChatCreate', { ...NEW, memory_off: true })).type).toBe('Success');
    expect(scheduler.list()[0].memoryOff).toBe(false);
    const { id: _id, ...made } = scheduler.list()[0];
    const quiet = await scheduler.create({ ...made, ...NEW_SETUP_OFF, name: 'Quiet' });
    await send('ScheduledChatUpdate', { scheduled_chat_id: quiet.id, name: 'Renamed', instructions: 'Different words.' });
    expect(scheduler.list().find((c) => c.id === quiet.id)).toMatchObject({ name: 'Renamed', memoryOff: true });
  });
});
