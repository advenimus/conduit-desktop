// @vitest-environment node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { generateKeyPair } from '../../pairing/noise.js';
import type { ChatEvent } from '../../chats/chat-events.js';
import { HostLink, type RemoteActionEntry } from '../host-link.js';
import { RemoteChatNotFound, RemoteNeedsUnlock, type RemoteChats, type RemoteChatWatch } from '../remote-chats.js';
import { signApproval } from '../approval-signature.js';
import { APPROVAL, LINK_ID, pairedLink, RemotePhone, runOf } from './remote-phone.js';
import { PHONE_MESSAGE_MAX_BYTES } from '../remote-wire.js';

const NO_SCHEDULED = { list: vi.fn(), setPaused: vi.fn(), runNow: vi.fn() };
const SETTINGS = { chatId: 'c1', provider: 'claude', ended: false, busy: false, approvalMode: 'ask' };
const PAGE = { chatId: 'c1', provider: 'codex' as const, total: 2, from: 0, events: [], live: true, running: false };

function fakeChats(): RemoteChats & { [K in keyof RemoteChats]: ReturnType<typeof vi.fn> } {
  return {
    summary: vi.fn(async () => ({ hostName: 'Desk', needsUnlock: false, lockedVaults: [], needsYou: [] })),
    info: vi.fn(async () => ({ hostName: 'Desk', newChat: { providers: ['claude', 'codex'], approvalMode: 'ask', vaults: [] } })),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(async () => PAGE),
    send: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    start: vi.fn(async () => ({ chatId: 'new-chat' })),
    watch: vi.fn(),
    question: vi.fn(async () => null),
    answer: vi.fn(async () => 'accepted'),
    settings: vi.fn(async () => SETTINGS),
    change: vi.fn(async () => {}),
  } as never;
}

function world(opts: { signedIn?: boolean; plan?: boolean; planAllows?: () => Promise<boolean>; approvalKey?: null } = {}) {
  const paired = pairedLink();
  const { phoneKey } = paired;
  const link = opts.approvalKey === null ? { ...paired.link, approvalKey: null } : paired.link;
  const chats = fakeChats();
  const sent: Buffer[] = [];
  const logged: RemoteActionEntry[] = [];
  const state = { signedIn: opts.signedIn ?? true, plan: opts.plan ?? true };
  const wrote: string[] = [];
  let clock = 1000;
  let ticks = 0;
  const host = new HostLink(link, {
    chats,
    scheduled: NO_SCHEDULED,
    send: (frames) => sent.push(...frames),
    log: (entry) => logged.push(entry),
    signedIn: () => state.signedIn,
    planAllows: opts.planAllows ?? (async () => state.plan),
    now: () => (clock += 5),
    clock: () => (ticks += 5),
    wrote: (chatId) => wrote.push(chatId),
  });
  const phone = new RemotePhone(link, phoneKey);
  const take = () => sent.splice(0);
  async function connect(p = phone) {
    await host.receive(p.hello());
    p.answer(take()[0]);
  }
  async function ask(t: string, args?: Record<string, unknown>, id?: string) {
    const req = phone.request(t, args, id);
    for (const f of req.frames) await host.receive(f);
    return phone.read(take());
  }
  return { host, link, phone, phoneKey, chats, sent, logged, state, wrote, take, connect, ask };
}

describe("the host's side of a paired phone's chat link", () => {
  it('maps each request to the host chat action it names and answers with its result', async () => {
    const w = world();
    await w.connect();
    expect(await w.ask('host.info', undefined, 'i')).toEqual([{ v: 1, re: 'i', ok: true, result: { hostName: 'Desk', newChat: { providers: ['claude', 'codex'], approvalMode: 'ask', vaults: [] } } }]);
    expect(await w.ask('chats.list', undefined, 'l')).toEqual([{ v: 1, re: 'l', ok: true, result: { chats: [], needsYou: [] } }]);
    expect(await w.ask('chat.read', { chatId: 'c1', before: 40, limit: 20 }, 'r')).toEqual([{ v: 1, re: 'r', ok: true, result: PAGE }]);
    expect(w.chats.read).toHaveBeenCalledWith('c1', 40, 20);
    expect(await w.ask('chat.send', { chatId: 'c1', text: 'hello' }, 's')).toEqual([{ v: 1, re: 's', ok: true, result: {} }]);
    expect(w.chats.send).toHaveBeenCalledWith('c1', 'hello');
    const start = { provider: 'claude', approvalMode: 'ask_for_changes', reach: ['v1'] };
    expect(await w.ask('chat.start', { ...start, text: 'go' }, 'n')).toEqual([{ v: 1, re: 'n', ok: true, result: { chatId: 'new-chat' } }]);
    expect(w.chats.start).toHaveBeenCalledWith(start, 'go');
  });

  it('starts every answer with v then re, so a phone can name the request of an answer it cannot take', async () => {
    const w = world();
    await w.connect();
    const answers = [...(await w.ask('chats.list', undefined, 'l')), ...(await w.ask('no.such', undefined, 'u'))];
    expect(answers.map((a) => a.ok)).toEqual([true, false]);
    for (const answer of answers) expect(Object.keys(answer).slice(0, 2)).toEqual(['v', 're']);
  });

  it('answers that an answer is too large for a phone rather than send it, and the link goes on', async () => {
    const w = world();
    await w.connect();
    const huge = { type: 'notice', text: 'x'.repeat(PHONE_MESSAGE_MAX_BYTES) };
    w.chats.read.mockResolvedValueOnce({ ...PAGE, events: [huge] });
    expect(await w.ask('chat.read', { chatId: 'c1' }, 'big')).toEqual([
      { v: 1, re: 'big', ok: false, error: { code: 'failed', message: 'This is too large to send to a phone. Open it on the computer.' } },
    ]);
    expect(await w.ask('chat.read', { chatId: 'c1' }, 'next')).toEqual([{ v: 1, re: 'next', ok: true, result: PAGE }]);
  });

  it("reads a chat's settings and hands each change to the chats, once per id, logged under its own name", async () => {
    const w = world();
    await w.connect();
    expect(await w.ask('chat.settings', { chatId: 'c1' }, 'g')).toEqual([{ v: 1, re: 'g', ok: true, result: SETTINGS }]);
    expect(w.chats.settings).toHaveBeenCalledWith('c1');
    const changes = [
      ['chat.set_model', { model: 'opus' }, { kind: 'model', model: 'opus' }],
      ['chat.set_effort', { effort: null }, { kind: 'effort', effort: null }],
      ['chat.set_approval_mode', { mode: 'full_auto' }, { kind: 'approval_mode', mode: 'full_auto' }],
      ['chat.set_reach', { reach: 'all' }, { kind: 'reach', reach: 'all' }],
    ] as const;
    for (const [t, args, change] of changes) {
      expect(await w.ask(t, { chatId: 'c1', ...args }, t)).toEqual([{ v: 1, re: t, ok: true, result: {} }]);
      expect(w.chats.change).toHaveBeenLastCalledWith('c1', change);
      await w.ask(t, { chatId: 'c1', ...args }, t);
    }
    expect(w.chats.change).toHaveBeenCalledTimes(4);
    expect(w.logged.map((e) => e.request)).toEqual(['chat.settings', 'chat.set_model', 'chat.set_effort', 'chat.set_approval_mode', 'chat.set_reach']);
  });

  it("says why a change was refused in the chat's own words", async () => {
    const w = world();
    await w.connect();
    w.chats.change.mockRejectedValueOnce(new Error('This chat is not open.'));
    expect(await w.ask('chat.set_model', { chatId: 'c1', model: 'opus' }, 'm')).toEqual([
      { v: 1, re: 'm', ok: false, error: { code: 'failed', message: 'This chat is not open.' } },
    ]);
    w.chats.settings.mockRejectedValueOnce(new RemoteChatNotFound());
    expect(await w.ask('chat.settings', { chatId: 'nope' }, 'g')).toEqual([{ v: 1, re: 'g', ok: false, error: { code: 'not_found', message: 'This chat was not found.' } }]);
  });

  it('stops the reply of a chat on request, and says nothing was written to it', async () => {
    const w = world();
    await w.connect();
    expect(await w.ask('chat.stop', { chatId: 'c1' }, 'x')).toEqual([{ v: 1, re: 'x', ok: true, result: {} }]);
    expect(w.chats.stop).toHaveBeenCalledWith('c1');
    expect(w.wrote).toEqual([]);
    expect(w.logged.map((e) => [e.request, e.chatId, e.result])).toEqual([['chat.stop', 'c1', 'ran']]);
  });

  it('acts once on a stop sent again under the same id, so a stop kept on the phone never stops a later reply', async () => {
    const w = world();
    await w.connect();
    const first = await w.ask('chat.stop', { chatId: 'c1' }, 'stop-1');
    await w.connect();
    expect(await w.ask('chat.stop', { chatId: 'c1' }, 'stop-1')).toEqual(first);
    expect(w.chats.stop).toHaveBeenCalledTimes(1);
  });

  it('names its memory of acted ids when each session opens: the same for every session of this link, another for a new one', async () => {
    const w = world();
    await w.connect();
    const run = w.phone.run;
    expect(run).toBe(w.host.run);
    expect(run).toMatch(/^[A-Za-z0-9_-]{22}$/);
    await w.connect();
    expect(w.phone.run).toBe(run);
    const fresh = world();
    await fresh.connect();
    expect(fresh.phone.run).not.toBe(run);
  });

  it('says which chats the phone wrote to, once the chat took the message', async () => {
    const w = world();
    await w.connect();
    await w.ask('chat.send', { chatId: 'c1', text: 'hello' });
    await w.ask('chat.start', { provider: 'claude', text: 'go' });
    w.chats.send.mockRejectedValueOnce(new Error('The chat is busy.'));
    await w.ask('chat.send', { chatId: 'c2', text: 'again' });
    await w.ask('chat.read', { chatId: 'c3' });
    expect(w.wrote).toEqual(['c1', 'new-chat']);
  });

  it('serves nothing to a phone key that was not paired to this link, and answers it nothing', async () => {
    const w = world();
    const stranger = new RemotePhone(w.link, generateKeyPair());
    await w.host.receive(stranger.hello());
    expect(w.take()).toEqual([]);
    expect(w.host.open).toBe(false);
    expect(w.chats.list).not.toHaveBeenCalled();
    expect(w.logged).toEqual([]);
  });

  it('refuses a request the link does not carry, such as taking over a session, and calls nothing', async () => {
    const w = world();
    await w.connect();
    for (const t of ['session.take_over', 'session.hand_back', 'approval.answer']) {
      const [reply] = await w.ask(t, { sessionId: 's1' }, 'x');
      expect(reply).toEqual({ v: 1, re: 'x', ok: false, error: { code: 'unknown_request', message: 'This computer does not take that request.' } });
    }
    for (const fn of Object.values(w.chats)) expect(fn).not.toHaveBeenCalled();
    expect(w.logged.map((e) => [e.request, e.result])).toEqual([['session.take_over', 'refused'], ['session.hand_back', 'refused'], ['approval.answer', 'refused']]);
  });

  it('names the paired phone and the chat in the action log for each request', async () => {
    const w = world();
    await w.connect();
    await w.ask('chats.list');
    await w.ask('chat.send', { chatId: 'c1', text: 'hello' });
    await w.ask('chat.start', { provider: 'claude', text: 'go' });
    w.chats.read.mockRejectedValueOnce(new RemoteChatNotFound());
    await w.ask('chat.read', { chatId: 'gone' });
    expect(w.logged).toStrictEqual([
      { remoteName: "Sam's iPhone", request: 'chats.list', chatId: null, result: 'ran', errorCode: null, at: 1005, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.send', chatId: 'c1', result: 'ran', errorCode: null, at: 1010, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.start', chatId: 'new-chat', result: 'ran', errorCode: null, at: 1015, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.read', chatId: 'gone', result: 'failed', errorCode: 'NOT_FOUND', at: 1020, durationMs: 5 },
    ]);
  });

  it('acts once on a message or new chat sent again under the same id, even after a reconnect, and answers it the same', async () => {
    const w = world();
    await w.connect();
    const first = await w.ask('chat.send', { chatId: 'c1', text: 'hello' }, 'same');
    await w.connect();
    const again = await w.ask('chat.send', { chatId: 'c1', text: 'hello' }, 'same');
    expect(again).toEqual(first);
    expect(w.chats.send).toHaveBeenCalledTimes(1);
    await w.ask('chat.start', { provider: 'claude', text: 'go' }, 'new');
    await w.ask('chat.start', { provider: 'claude', text: 'go' }, 'new');
    expect(w.chats.start).toHaveBeenCalledTimes(1);
    await w.ask('chat.send', { chatId: 'c1', text: 'hello' }, 'other');
    expect(w.chats.send).toHaveBeenCalledTimes(2);
    expect(w.logged.filter((e) => e.request === 'chat.send')).toHaveLength(2);
  });

  it('forgets the oldest acted-on id only after 200 newer ones', async () => {
    const w = world();
    await w.connect();
    await w.ask('chat.send', { chatId: 'c1', text: 'x' }, 'first');
    for (let i = 0; i < 199; i++) await w.ask('chat.send', { chatId: 'c1', text: 'x' }, `n${i}`);
    await w.ask('chat.send', { chatId: 'c1', text: 'x' }, 'first');
    expect(w.chats.send).toHaveBeenCalledTimes(200);
    await w.ask('chat.send', { chatId: 'c1', text: 'x' }, 'n199');
    await w.ask('chat.send', { chatId: 'c1', text: 'x' }, 'first');
    expect(w.chats.send).toHaveBeenCalledTimes(202);
  });

  it('takes a long message sent in parts, and ends the session on one over 1 MiB', async () => {
    const w = world();
    await w.connect();
    const long = 'x'.repeat(200_000);
    expect(await w.ask('chat.send', { chatId: 'c1', text: long }, 'long')).toMatchObject([{ re: 'long', ok: true }]);
    expect(w.chats.send).toHaveBeenCalledWith('c1', long);
    const tooLong = w.phone.request('chat.send', { chatId: 'c1', text: 'x'.repeat(1024 * 1024) });
    for (const f of tooLong.frames.slice(0, -1)) await w.host.receive(f);
    expect(w.host.open).toBe(true);
    await w.host.receive(tooLong.frames.at(-1)!);
    expect(w.host.open).toBe(false);
    expect(w.chats.send).toHaveBeenCalledTimes(1);
  });

  it('logs a request it does not know by its name only when that is a short plain name', async () => {
    const w = world();
    await w.connect();
    for (const t of ['Bad Name', `a${'b'.repeat(64)}`, 'x\nsession.take_over', 'chat.delete']) for (const f of w.phone.raw({ v: 1, id: 'k', t })) await w.host.receive(f);
    for (const f of w.phone.raw({ v: 1, id: 'k', t: 7 })) await w.host.receive(f);
    expect(w.logged.map((e) => e.request)).toEqual(['unknown', 'unknown', 'unknown', 'chat.delete', 'unknown']);
  });

  it('reads again on a repeated read, which changes nothing', async () => {
    const w = world();
    await w.connect();
    await w.ask('chats.list', undefined, 'x');
    await w.ask('chats.list', undefined, 'x');
    expect(w.chats.list).toHaveBeenCalledTimes(2);
  });

  it.each(['sign-out', 'dropped link'])('refuses actions after a %s during the plan check', async (reason) => {
    let allow!: (value: boolean) => void;
    const plan = new Promise<boolean>((resolve) => { allow = resolve; });
    const w = world({ planAllows: () => plan });
    await w.connect();
    const start = w.ask('chat.start', { provider: 'claude', text: 'go' }, 'new');
    const run = w.ask('scheduled.run_now', { id: 's1' }, 'schedule');
    if (reason === 'sign-out') w.state.signedIn = false;
    else w.host.drop();
    allow(true);
    await Promise.all([start, run]);
    expect(w.chats.start).not.toHaveBeenCalled();
    expect(NO_SCHEDULED.runNow).not.toHaveBeenCalled();
    expect(w.logged.map((entry) => entry.result)).toEqual(['refused', 'refused']);
  });

  it('refuses every request while this computer is signed out', async () => {
    const w = world({ signedIn: false });
    await w.connect();
    expect(await w.ask('chats.list', undefined, 'a')).toEqual([{ v: 1, re: 'a', ok: false, error: { code: 'refused', message: 'Sign in on this computer to reach its chats.' } }]);
    expect(w.chats.list).not.toHaveBeenCalled();
    expect(w.logged.map((e) => e.result)).toEqual(['refused']);
  });

  it('passes on what the chat said went wrong, but never a system error', async () => {
    const w = world();
    await w.connect();
    w.chats.send.mockRejectedValueOnce(new Error('That is not an approval mode.'));
    expect((await w.ask('chat.send', { chatId: 'c1', text: 'x' }))[0]).toMatchObject({ ok: false, error: { code: 'failed', message: 'That is not an approval mode.' } });
    w.chats.send.mockRejectedValueOnce(Object.assign(new Error("EACCES: permission denied, open '/Users/sam/secret'"), { code: 'EACCES' }));
    expect((await w.ask('chat.send', { chatId: 'c1', text: 'x' }))[0]).toMatchObject({ ok: false, error: { code: 'failed', message: 'Something went wrong on this computer.' } });
    w.chats.send.mockRejectedValueOnce(new Error(''));
    expect((await w.ask('chat.send', { chatId: 'c1', text: 'x' }))[0]).toMatchObject({ ok: false, error: { code: 'failed', message: 'Something went wrong on this computer.' } });
    w.chats.send.mockRejectedValueOnce('not an error');
    expect((await w.ask('chat.send', { chatId: 'c1', text: 'x' }))[0]).toMatchObject({ ok: false, error: { code: 'failed', message: 'Something went wrong on this computer.' } });
    w.chats.read.mockRejectedValueOnce(new RemoteChatNotFound());
    expect((await w.ask('chat.read', { chatId: 'c9' }))[0]).toMatchObject({ ok: false, error: { code: 'not_found', message: 'This chat was not found.' } });
    expect(w.logged.map((e) => [e.result, e.errorCode])).toEqual([
      ['failed', 'FAILED'], ['failed', 'FAILED'], ['failed', 'FAILED'], ['failed', 'FAILED'], ['failed', 'NOT_FOUND'],
    ]);
  });

  it('still answers when the action log cannot be written, saying only what kind of failure it was', async () => {
    const w = world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await w.connect();
    const failing = new HostLink(w.link, { chats: w.chats, scheduled: NO_SCHEDULED, send: (f) => w.sent.push(...f), log: () => { throw new TypeError('disk'); }, signedIn: () => true, planAllows: async () => true, now: () => 1 });
    await failing.receive(w.phone.hello());
    w.phone.answer(w.take()[0]);
    const req = w.phone.request('chats.list', undefined, 'q');
    await failing.receive(req.frames[0]);
    expect(w.phone.read(w.take())).toMatchObject([{ re: 'q', ok: true }]);
    expect(warn).toHaveBeenCalledWith('[remote] could not write an action record', { name: 'TypeError' });
    warn.mockRestore();
  });

  it('answers a request with no usable id with nothing, and logs it refused', async () => {
    const w = world();
    await w.connect();
    for (const f of w.phone.raw({ v: 1, t: 'chats.list' })) await w.host.receive(f);
    expect(w.take()).toEqual([]);
    expect(w.logged.map((e) => [e.request, e.result, e.errorCode])).toEqual([['chats.list', 'refused', 'BAD_REQUEST']]);
  });

  it('drops an answer whose session ended before it was ready', async () => {
    const w = world();
    await w.connect();
    let release!: () => void;
    w.chats.list.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ chats: [], needsYou: [] }))));
    const req = w.phone.request('chats.list');
    const pending = w.host.receive(req.frames[0]);
    await vi.waitFor(() => expect(w.chats.list).toHaveBeenCalled());
    await w.connect();
    release();
    await pending;
    expect(w.take()).toEqual([]);
  });

  it('tells an open session when the chat list changed', async () => {
    const w = world();
    w.host.changed();
    expect(w.take()).toEqual([]);
    await w.connect();
    w.host.changed();
    expect(w.phone.read(w.take())).toEqual([{ v: 1, t: 'chats.changed' }]);
  });
});

describe('watching a chat from the phone', () => {
  function fakeWatch(events: ChatEvent[]) {
    let listener: ((index: number, event: ChatEvent) => void) | null = null;
    const watch: RemoteChatWatch & { stop: ReturnType<typeof vi.fn<() => void>> } = {
      events,
      listen: (fn) => {
        listener = fn;
      },
      stop: vi.fn<() => void>(),
    };
    return { watch, emit: (index: number, event: ChatEvent) => listener?.(index, event) };
  }

  const said = (text: string): ChatEvent => ({ type: 'user_message', text });

  it('answers with how many events the chat has, sends those after `from`, then each new one as it is saved', async () => {
    const w = world();
    await w.connect();
    const { watch, emit } = fakeWatch([said('a'), said('b'), said('c')]);
    w.chats.watch.mockResolvedValueOnce(watch);
    const got = await w.ask('chat.watch', { chatId: 'c1', from: 1 }, 'w');
    expect(got).toEqual([
      { v: 1, re: 'w', ok: true, result: { total: 3 } },
      { v: 1, t: 'chat.event', chatId: 'c1', index: 1, event: said('b') },
      { v: 1, t: 'chat.event', chatId: 'c1', index: 2, event: said('c') },
    ]);
    emit(3, said('d'));
    expect(w.phone.read(w.take())).toEqual([{ v: 1, t: 'chat.event', chatId: 'c1', index: 3, event: said('d') }]);
    await w.ask('chat.unwatch', { chatId: 'c1' });
    expect(watch.stop).toHaveBeenCalled();
  });

  it('watches from the end, or from up to 200 events back', async () => {
    const w = world();
    await w.connect();
    const events = Array.from({ length: 201 }, (_, i) => said(String(i)));
    w.chats.watch.mockResolvedValueOnce(fakeWatch(events).watch);
    expect((await w.ask('chat.watch', { chatId: 'c1', from: 201 }))[0]).toEqual({ v: 1, re: expect.any(String), ok: true, result: { total: 201 } });
    w.chats.watch.mockResolvedValueOnce(fakeWatch(events).watch);
    const back = await w.ask('chat.watch', { chatId: 'c1', from: 1 });
    expect(back).toHaveLength(201);
    expect(back.at(-1)).toMatchObject({ t: 'chat.event', index: 200 });
  });

  it('refuses to watch from past the end, or from too far back, and stops that watch', async () => {
    const w = world();
    await w.connect();
    const ahead = fakeWatch([said('a')]);
    w.chats.watch.mockResolvedValueOnce(ahead.watch);
    expect((await w.ask('chat.watch', { chatId: 'c1', from: 2 }))[0]).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'The chat has fewer events than that.' } });
    expect(ahead.watch.stop).toHaveBeenCalled();
    const far = fakeWatch(Array.from({ length: 201 }, (_, i) => said(String(i))));
    w.chats.watch.mockResolvedValueOnce(far.watch);
    expect((await w.ask('chat.watch', { chatId: 'c1', from: 0 }))[0]).toMatchObject({ ok: false, error: { code: 'bad_request', message: 'Read the chat first, then watch it from its end.' } });
    expect(far.watch.stop).toHaveBeenCalled();
  });

  it('stops every watch when the session ends or the relay link drops, and a new session starts with none', async () => {
    const w = world();
    await w.connect();
    const one = fakeWatch([]);
    w.chats.watch.mockResolvedValueOnce(one.watch);
    await w.ask('chat.watch', { chatId: 'c1', from: 0 });
    await w.connect();
    expect(one.watch.stop).toHaveBeenCalled();
    one.emit(0, said('late'));
    expect(w.take()).toEqual([]);
    const two = fakeWatch([]);
    w.chats.watch.mockResolvedValueOnce(two.watch);
    await w.ask('chat.watch', { chatId: 'c2', from: 0 });
    w.host.drop();
    expect(two.watch.stop).toHaveBeenCalled();
    expect(w.host.open).toBe(false);
  });

  it('watches at most four chats at once, and watching one again replaces its watch', async () => {
    const w = world();
    await w.connect();
    const watches = Array.from({ length: 6 }, () => fakeWatch([]));
    for (const f of watches) w.chats.watch.mockResolvedValueOnce(f.watch);
    for (const id of ['a', 'b', 'c', 'd']) expect((await w.ask('chat.watch', { chatId: id, from: 0 }))[0]).toMatchObject({ ok: true });
    expect((await w.ask('chat.watch', { chatId: 'e', from: 0 }))[0]).toMatchObject({ ok: false, error: { code: 'refused', message: 'Watch at most 4 chats at once.' } });
    expect(w.chats.watch).toHaveBeenCalledTimes(4);
    expect((await w.ask('chat.watch', { chatId: 'a', from: 0 }))[0]).toMatchObject({ ok: true });
    expect(watches[0].watch.stop).toHaveBeenCalled();
    await w.ask('chat.unwatch', { chatId: 'b' });
    expect((await w.ask('chat.unwatch', { chatId: 'not-watched' }))[0]).toMatchObject({ ok: true, result: {} });
    expect((await w.ask('chat.watch', { chatId: 'e', from: 0 }))[0]).toMatchObject({ ok: true });
  });

  it('keeps to four watches when the phone asks for more at once', async () => {
    const w = world();
    await w.connect();
    const watches = Array.from({ length: 6 }, () => fakeWatch([]));
    for (const f of watches) w.chats.watch.mockResolvedValueOnce(f.watch);
    const asked = ['a', 'b', 'c', 'd', 'e', 'f'].map((chatId) => w.phone.request('chat.watch', { chatId, from: 0 }));
    await Promise.all(asked.flatMap((r) => r.frames).map((f) => w.host.receive(f)));
    const answers = w.phone.read(w.take()).filter((m) => 're' in m);
    expect(answers.filter((m) => m.ok)).toHaveLength(4);
    expect(answers.filter((m) => !m.ok)).toEqual(Array(2).fill(expect.objectContaining({ error: { code: 'refused', message: 'Watch at most 4 chats at once.' } })));
    expect(watches.filter((f) => f.watch.stop.mock.calls.length > 0)).toHaveLength(2);
  });

  it('gives a new session its own four watches', async () => {
    const w = world();
    await w.connect();
    w.chats.watch.mockImplementation(async () => fakeWatch([]).watch);
    for (const id of ['a', 'b', 'c', 'd']) await w.ask('chat.watch', { chatId: id, from: 0 });
    await w.connect();
    for (const id of ['e', 'f', 'g', 'h']) expect((await w.ask('chat.watch', { chatId: id, from: 0 }))[0]).toMatchObject({ ok: true });
  });

  it('stops a watch that came back after its session ended', async () => {
    const w = world();
    await w.connect();
    const late = fakeWatch([]);
    let release!: () => void;
    w.chats.watch.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(late.watch))));
    const req = w.phone.request('chat.watch', { chatId: 'c1', from: 0 });
    const pending = w.host.receive(req.frames[0]);
    await vi.waitFor(() => expect(w.chats.watch).toHaveBeenCalled());
    w.host.drop();
    release();
    await pending;
    expect(late.watch.stop).toHaveBeenCalled();
  });
});

const QUESTION = {
  requestId: 'q-1',
  kind: 'normal' as const,
  choices: ['once', 'asset_in_chat', 'deny'],
  vault: { id: 'v1', name: 'Work' },
  agentName: 'Claude',
  selfDeclared: false,
  chat: { id: 'c1', name: 'Fix it' },
  mode: 'ask_for_changes',
  detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'uptime' },
  call: 'tag-1',
};
const ALWAYS = { ...QUESTION, requestId: 'q-2', kind: 'always_ask' as const, choices: ['once', 'deny'], call: 'tag-2', chat: null };

describe('answering a question from the paired phone', () => {
  type Listed = { requestId: string; call: string; offer: { id: string; expiresInMs: number; expiresAt: number; nonce: string } };

  async function asked(questions: (typeof QUESTION | typeof ALWAYS)[] = [QUESTION, ALWAYS], opts: { approvalKey?: null } = {}) {
    const w = world(opts);
    w.chats.list.mockResolvedValue({ chats: [], needsYou: questions });
    await w.connect();
    const [reply] = await w.ask('chats.list');
    const listed = (reply as { result: { needsYou: Listed[] } }).result.needsYou;
    const offerOf = (requestId: string) => listed.find((q) => q.requestId === requestId)!.offer.id;
    const listedAs = (requestId: string) => listed.find((q) => q.requestId === requestId)!;
    return { ...w, listed, offerOf, listedAs };
  }

  const reply = (offer: string, over: Record<string, unknown> = {}) => ({ requestId: 'q-1', call: 'tag-1', offer, choice: 'once', ...over });
  /** What the phone's key signs to allow `q` with `choice`, from what the host listed. */
  const signed = (q: Listed, choice = 'once') =>
    signApproval(APPROVAL.privateKey, { linkId: LINK_ID, requestId: q.requestId, call: q.call, offerId: q.offer.id, expiresAt: q.offer.expiresAt, nonce: q.offer.nonce, choice });

  it('lists each waiting question with an offer to answer it: ten minutes, or two for an always-ask question', async () => {
    const w = await asked();
    expect(w.listed.map((q) => [q.requestId, q.offer.expiresInMs])).toEqual([['q-1', 600_000], ['q-2', 120_000]]);
    expect(w.listed[0]).toEqual({ ...QUESTION, offer: { id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), expiresInMs: 600_000, expiresAt: expect.any(Number), nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) } });
    expect(w.listed[1].offer.expiresAt - w.listed[0].offer.expiresAt).toBe(120_000 - 600_000 + 5);
    expect(new Set(w.listed.map((q) => q.offer.id)).size).toBe(2);
    expect(new Set(w.listed.map((q) => q.offer.nonce)).size).toBe(2);
  });

  it('takes one tap on a normal question and answers it through the chats, naming the phone and the choice in the log', async () => {
    const w = await asked();
    expect(await w.ask('question.answer', reply(w.offerOf('q-1')), 'a')).toEqual([{ v: 1, re: 'a', ok: true, result: {} }]);
    expect(w.chats.answer).toHaveBeenCalledWith('q-1', 'tag-1', { choice: 'once' }, { via: 'phone', phone: "Sam's iPhone", verified: false, linkId: LINK_ID });
    expect(w.logged.at(-1)).toMatchObject({ remoteName: "Sam's iPhone", request: 'question.answer', chatId: 'c1', result: 'ran', errorCode: null, answer: 'once' });
  });

  it('refuses an answer naming another question, another call, or an offer it never made, and answers nothing', async () => {
    const w = await asked();
    const offer = w.offerOf('q-1');
    const refused = { code: 'refused', message: 'That answer is not for this question.' };
    expect(await w.ask('question.answer', reply(offer, { requestId: 'q-2' }), 'x')).toEqual([{ v: 1, re: 'x', ok: false, error: refused }]);
    expect(await w.ask('question.answer', reply(offer, { call: 'tag-9' }), 'y')).toEqual([{ v: 1, re: 'y', ok: false, error: refused }]);
    const [stale] = await w.ask('question.answer', reply('made-up'), 'z');
    expect(stale).toMatchObject({ ok: false, error: { code: 'expired' } });
    expect(w.chats.answer).not.toHaveBeenCalled();
    expect(w.logged.slice(-3).map((e) => [e.result, e.errorCode, e.answer])).toEqual([['refused', 'REFUSED', undefined], ['refused', 'REFUSED', undefined], ['refused', 'EXPIRED', undefined]]);
  });

  it('refuses an answer past its offer’s expiry', async () => {
    let clock = 0;
    const w = world();
    const chats = w.chats;
    chats.list.mockResolvedValue({ chats: [], needsYou: [QUESTION] });
    const host = new HostLink(w.link, { chats, scheduled: NO_SCHEDULED, send: (f) => w.sent.push(...f), log: () => {}, signedIn: () => true, planAllows: async () => true, now: () => clock, clock: () => clock });
    await host.receive(w.phone.hello());
    w.phone.answer(w.take()[0]);
    const send = async (t: string, args?: Record<string, unknown>) => {
      for (const f of w.phone.request(t, args).frames) await host.receive(f);
      return w.phone.read(w.take())[0] as { ok: boolean; result: { needsYou: { offer: { id: string } }[] }; error: { code: string } };
    };
    const offer = (await send('chats.list')).result.needsYou[0].offer.id;
    clock = 599_999;
    w.chats.answer.mockResolvedValueOnce('not_waiting');
    expect((await send('question.answer', reply(offer))).error.code).toBe('already_answered');
    chats.answer.mockClear();
    clock = 600_000;
    expect((await send('question.answer', reply(offer))).error.code).toBe('expired');
    expect(chats.answer).not.toHaveBeenCalled();
  });

  it('allows an always-ask question only with the phone key’s signature over the offer, and takes a Deny without', async () => {
    const w = await asked();
    const offer = w.offerOf('q-2');
    const bound = { requestId: 'q-2', call: 'tag-2', offer };
    const notVerified = { code: 'not_verified', message: 'Confirm it is you on your phone to allow this.' };
    expect(await w.ask('question.answer', { ...bound, choice: 'once' }, 'a')).toEqual([{ v: 1, re: 'a', ok: false, error: notVerified }]);
    expect(await w.ask('question.answer', { ...bound, choice: 'once', sig: signed(w.listedAs('q-1')) }, 'a2')).toEqual([{ v: 1, re: 'a2', ok: false, error: notVerified }]);
    expect(await w.ask('question.answer', { ...bound, choice: 'once', verified: 'biometry' }, 'a3')).toEqual([{ v: 1, re: 'a3', ok: false, error: notVerified }]);
    expect(w.chats.answer).not.toHaveBeenCalled();
    expect(await w.ask('question.answer', { ...bound, choice: 'once', sig: signed(w.listedAs('q-2')) }, 'b')).toMatchObject([{ ok: true }]);
    expect(await w.ask('question.answer', { ...bound, choice: 'deny', note: 'no' }, 'c')).toMatchObject([{ ok: true }]);
    const phone = (verified: boolean) => ({ via: 'phone', phone: "Sam's iPhone", verified, linkId: LINK_ID });
    expect(w.chats.answer.mock.calls).toEqual([['q-2', 'tag-2', { choice: 'once' }, phone(true)], ['q-2', 'tag-2', { choice: 'deny', note: 'no' }, phone(false)]]);
    expect(w.logged.at(-1)).toMatchObject({ chatId: null, answer: 'deny' });
  });

  it('asks a phone paired without an approval key to pair again before it allows an always-ask question; its other answers still work', async () => {
    const w = await asked([QUESTION, ALWAYS], { approvalKey: null });
    const pairAgain = { code: 'not_verified', message: 'Pair again to approve this from your phone.' };
    expect(await w.ask('question.answer', { requestId: 'q-2', call: 'tag-2', offer: w.offerOf('q-2'), choice: 'once', sig: signed(w.listedAs('q-2')) }, 'a')).toEqual([
      { v: 1, re: 'a', ok: false, error: pairAgain },
    ]);
    expect(w.chats.answer).not.toHaveBeenCalled();
    expect(await w.ask('question.answer', { requestId: 'q-2', call: 'tag-2', offer: w.offerOf('q-2'), choice: 'deny' }, 'b')).toMatchObject([{ ok: true }]);
    expect(await w.ask('question.answer', reply(w.offerOf('q-1')), 'c')).toMatchObject([{ ok: true }]);
  });

  it('says "Already answered" when the question was answered elsewhere, and names a choice not offered or a changed call', async () => {
    const w = await asked();
    const offer = w.offerOf('q-1');
    w.chats.answer.mockResolvedValueOnce('not_waiting').mockResolvedValueOnce('not_offered').mockResolvedValueOnce('call_changed');
    expect(await w.ask('question.answer', reply(offer), 'a')).toEqual([{ v: 1, re: 'a', ok: false, error: { code: 'already_answered', message: 'Already answered.' } }]);
    expect(await w.ask('question.answer', reply(offer), 'b')).toEqual([{ v: 1, re: 'b', ok: false, error: { code: 'bad_request', message: 'That choice is not offered for this question.' } }]);
    expect(await w.ask('question.answer', reply(offer), 'c')).toEqual([{ v: 1, re: 'c', ok: false, error: { code: 'refused', message: 'That answer is not for this question.' } }]);
    expect(w.logged.slice(-3).map((e) => [e.result, e.errorCode, e.answer])).toEqual([['refused', 'ALREADY_ANSWERED', undefined], ['refused', 'BAD_REQUEST', undefined], ['refused', 'REFUSED', undefined]]);
  });

  it('answers once under one id, even after a reconnect, and repeats the first answer', async () => {
    const w = await asked();
    const first = await w.ask('question.answer', reply(w.offerOf('q-1')), 'same');
    await w.connect();
    expect(await w.ask('question.answer', reply(w.offerOf('q-1')), 'same')).toEqual(first);
    expect(w.chats.answer).toHaveBeenCalledTimes(1);
  });

  it('keeps the offers of one link to that link: another phone’s link cannot use them', async () => {
    const w = await asked();
    const offer = w.offerOf('q-1');
    const other = world();
    await other.connect();
    expect(await other.ask('question.answer', reply(offer), 'a')).toMatchObject([{ ok: false, error: { code: 'expired' } }]);
    expect(other.chats.answer).not.toHaveBeenCalled();
  });

  it('fetches one question with a fresh offer, or says it was already answered', async () => {
    const w = await asked();
    w.chats.question.mockResolvedValueOnce(ALWAYS);
    const [got] = (await w.ask('question.get', { requestId: 'q-2' }, 'g')) as { result: Listed }[];
    expect(got).toEqual({ v: 1, re: 'g', ok: true, result: { ...ALWAYS, offer: { id: expect.any(String), expiresInMs: 120_000, expiresAt: expect.any(Number), nonce: expect.any(String) } } });
    expect(got.result.offer.id).not.toBe(w.offerOf('q-2'));
    expect(w.chats.question).toHaveBeenCalledWith('q-2');
    expect(await w.ask('question.answer', { requestId: 'q-2', call: 'tag-2', offer: got.result.offer.id, choice: 'once', sig: signed(got.result) })).toMatchObject([{ ok: true }]);
    w.chats.question.mockResolvedValueOnce(QUESTION);
    await w.ask('question.get', { requestId: 'q-1' });
    expect(w.logged.at(-1)).toMatchObject({ request: 'question.get', chatId: 'c1', result: 'ran' });
    expect(await w.ask('question.get', { requestId: 'q-gone' }, 'h')).toEqual([{ v: 1, re: 'h', ok: false, error: { code: 'already_answered', message: 'Already answered.' } }]);
  });

  it('answers no question while this computer is signed out', async () => {
    const w = await asked();
    w.state.signedIn = false;
    expect(await w.ask('question.answer', reply(w.offerOf('q-1')))).toMatchObject([{ ok: false, error: { code: 'refused' } }]);
    expect(await w.ask('question.get', { requestId: 'q-1' })).toMatchObject([{ ok: false, error: { code: 'refused' } }]);
    expect(w.chats.answer).not.toHaveBeenCalled();
    expect(w.chats.question).not.toHaveBeenCalled();
  });
});

describe('host states and several hosts on the phone', () => {
  it('sums up the host with each waiting question offered for an answer, as the list offers it', async () => {
    const w = world();
    w.chats.summary.mockResolvedValue({ hostName: 'Desk', needsUnlock: true, lockedVaults: [{ id: 'v2', name: 'Home' }], needsYou: [QUESTION, ALWAYS] });
    await w.connect();
    const [reply] = await w.ask('host.summary', undefined, 's');
    expect(reply).toEqual({
      v: 1,
      re: 's',
      ok: true,
      result: {
        hostName: 'Desk',
        needsUnlock: true,
        lockedVaults: [{ id: 'v2', name: 'Home' }],
        needsYou: [
          { ...QUESTION, offer: { id: expect.any(String), expiresInMs: 600_000, expiresAt: expect.any(Number), nonce: expect.any(String) } },
          { ...ALWAYS, offer: { id: expect.any(String), expiresInMs: 120_000, expiresAt: expect.any(Number), nonce: expect.any(String) } },
        ],
      },
    });
    const offer = (reply as { result: { needsYou: { offer: { id: string } }[] } }).result.needsYou[0].offer.id;
    const answered = await w.ask('question.answer', { requestId: 'q-1', call: 'tag-1', offer, choice: 'once' }, 'a');
    expect(answered).toEqual([{ v: 1, re: 'a', ok: true, result: {} }]);
    expect(w.logged.map((e) => [e.request, e.result])).toEqual([['host.summary', 'ran'], ['question.answer', 'ran']]);
  });

  it('answers a new chat refused while the host needs an unlock with its own code, so the phone can say so', async () => {
    const w = world();
    w.chats.start.mockRejectedValueOnce(new RemoteNeedsUnlock());
    await w.connect();
    expect(await w.ask('chat.start', { provider: 'claude', text: 'go' }, 'n')).toEqual([
      { v: 1, re: 'n', ok: false, error: { code: 'needs_unlock', message: 'This computer needs an unlock. Unlock its trusted vaults there to start a chat.' } },
    ]);
    expect(w.logged.at(-1)).toMatchObject({ request: 'chat.start', result: 'refused', errorCode: 'NEEDS_UNLOCK' });
  });

  it('tells an open session when the host changed, such as a vault unlocked there', async () => {
    const w = world();
    w.host.hostChanged();
    expect(w.take()).toEqual([]);
    await w.connect();
    w.host.hostChanged();
    expect(w.phone.read(w.take())).toEqual([{ v: 1, t: 'host.changed' }]);
  });
});

describe('the paid gate on the host', () => {
  const PLAN_NEEDED = { code: 'plan_needed', message: 'Reaching this computer from a phone is part of the Pro and Team plans.' };

  it('serves no request of a pairing whose plan lapsed, with a code the phone shows its plan sheet for, and calls nothing', async () => {
    const w = world({ plan: false });
    await w.connect();
    for (const [t, args] of [['host.info'], ['host.summary'], ['chats.list'], ['chat.read', { chatId: 'c1' }], ['chat.send', { chatId: 'c1', text: 'hi' }], ['chat.start', { provider: 'claude', text: 'go' }], ['chat.watch', { chatId: 'c1', from: 0 }], ['question.get', { requestId: 'q-1' }]] as const) {
      expect(await w.ask(t, args, 'x')).toEqual([{ v: 1, re: 'x', ok: false, error: PLAN_NEEDED }]);
    }
    for (const fn of Object.values(w.chats)) expect(fn).not.toHaveBeenCalled();
    expect(new Set(w.logged.map((e) => `${e.result}:${e.errorCode}`))).toEqual(new Set(['refused:PLAN_NEEDED']));
  });

  it('serves the same pairing again once the plan is renewed, with nothing to pair again', async () => {
    const w = world({ plan: false });
    await w.connect();
    expect(await w.ask('chats.list', undefined, 'a')).toMatchObject([{ ok: false, error: { code: 'plan_needed' } }]);
    w.state.plan = true;
    expect(await w.ask('chats.list', undefined, 'b')).toEqual([{ v: 1, re: 'b', ok: true, result: { chats: [], needsYou: [] } }]);
  });

  it('refuses a message sent again after a lapse under an id first refused, and acts on it under a new id after renewal', async () => {
    const w = world({ plan: false });
    await w.connect();
    await w.ask('chat.send', { chatId: 'c1', text: 'hi' }, 'same');
    w.state.plan = true;
    expect(await w.ask('chat.send', { chatId: 'c1', text: 'hi' }, 'same')).toMatchObject([{ ok: false, error: { code: 'plan_needed' } }]);
    expect(await w.ask('chat.send', { chatId: 'c1', text: 'hi' }, 'new')).toMatchObject([{ ok: true }]);
    expect(w.chats.send).toHaveBeenCalledTimes(1);
  });

  it('asks the sign-in first: signed out at the host is refused as before, whatever the plan', async () => {
    const w = world({ signedIn: false, plan: false });
    await w.connect();
    expect(await w.ask('chats.list')).toMatchObject([{ ok: false, error: { code: 'refused' } }]);
  });
});

describe('the run id a phone reads when a session opens', () => {
  const vector = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../__vectors__/remote-session-open.json', import.meta.url)), 'utf8')) as {
    cases: { name: string; payload_hex: string; run: string | null }[];
  };

  it.each(vector.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(runOf(Buffer.from(c.payload_hex, 'hex'))).toBe(c.run);
  });
});
