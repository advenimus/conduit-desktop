// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { linkWorld } from './host-link-world.js';

const NIGHTLY = { id: 's1', name: 'Nightly', paused: true };

describe('scheduled chats from a paired phone', () => {
  it('lists scheduled chats, pauses or resumes one, and runs one now through the scheduler', async () => {
    const w = linkWorld();
    await w.connect();
    w.scheduled.list.mockResolvedValueOnce([NIGHTLY]);
    expect(await w.ask('scheduled.list', undefined, 'l')).toEqual([{ v: 1, re: 'l', ok: true, result: { scheduled: [NIGHTLY] } }]);
    w.scheduled.setPaused.mockResolvedValueOnce(NIGHTLY);
    expect(await w.ask('scheduled.set_paused', { id: 's1', paused: true }, 'p')).toEqual([{ v: 1, re: 'p', ok: true, result: { scheduled: NIGHTLY } }]);
    expect(w.scheduled.setPaused).toHaveBeenCalledWith('s1', true);
    expect(await w.ask('scheduled.run_now', { id: 's1' }, 'r')).toEqual([{ v: 1, re: 'r', ok: true, result: { chatId: 'run-chat' } }]);
    expect(w.scheduled.runNow).toHaveBeenCalledWith('s1');
    expect(w.logged.map((e) => [e.request, e.chatId, e.result])).toEqual([
      ['scheduled.list', null, 'ran'],
      ['scheduled.set_paused', null, 'ran'],
      ['scheduled.run_now', 'run-chat', 'ran'],
    ]);
  });

  it('starts one run, or pauses once, for a request sent again under the same id', async () => {
    const w = linkWorld();
    await w.connect();
    const first = await w.ask('scheduled.run_now', { id: 's1' }, 'same');
    await w.connect();
    expect(await w.ask('scheduled.run_now', { id: 's1' }, 'same')).toEqual(first);
    expect(w.scheduled.runNow).toHaveBeenCalledTimes(1);
    w.scheduled.setPaused.mockResolvedValue(NIGHTLY);
    await w.ask('scheduled.set_paused', { id: 's1', paused: true }, 'pause');
    await w.ask('scheduled.set_paused', { id: 's1', paused: true }, 'pause');
    expect(w.scheduled.setPaused).toHaveBeenCalledTimes(1);
  });

  it('passes on why a run could not start, as Run now at the desktop says it', async () => {
    const w = linkWorld();
    await w.connect();
    w.scheduled.runNow.mockRejectedValueOnce(new Error('Scheduled chats run on the Pro and Team plans. Upgrade to run this one.'));
    expect((await w.ask('scheduled.run_now', { id: 's1' }))[0]).toMatchObject({
      ok: false,
      error: { code: 'failed', message: 'Scheduled chats run on the Pro and Team plans. Upgrade to run this one.' },
    });
    expect(w.logged.map((e) => [e.request, e.result, e.errorCode])).toEqual([['scheduled.run_now', 'failed', 'FAILED']]);
  });

  it('refuses creating, changing or deleting a scheduled chat, touches nothing, and logs the refusal under the phone', async () => {
    const w = linkWorld();
    await w.connect();
    for (const t of ['scheduled.create', 'scheduled.update', 'scheduled.delete']) {
      expect((await w.ask(t, { id: 's1', name: 'x', instructions: 'y' }, 'c'))[0]).toEqual({
        v: 1,
        re: 'c',
        ok: false,
        error: { code: 'refused', message: 'Set up, change or delete scheduled chats on the computer itself.' },
      });
    }
    for (const fn of Object.values(w.scheduled)) expect(fn).not.toHaveBeenCalled();
    expect(w.logged.map((e) => [e.remoteName, e.request, e.result, e.errorCode])).toEqual([
      ["Sam's iPhone", 'scheduled.create', 'refused', 'REFUSED'],
      ["Sam's iPhone", 'scheduled.update', 'refused', 'REFUSED'],
      ["Sam's iPhone", 'scheduled.delete', 'refused', 'REFUSED'],
    ]);
  });

  it('refuses scheduled chats while this computer is signed out', async () => {
    const w = linkWorld();
    await w.connect();
    w.state.signedIn = false;
    expect((await w.ask('scheduled.run_now', { id: 's1' }))[0]).toMatchObject({ ok: false, error: { code: 'refused' } });
    expect(w.scheduled.runNow).not.toHaveBeenCalled();
  });
});
