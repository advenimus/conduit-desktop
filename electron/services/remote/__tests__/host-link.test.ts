// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { generateKeyPair } from '../../pairing/noise.js';
import type { ChatEvent } from '../../chats/chat-events.js';
import { HostLink, type RemoteActionEntry } from '../host-link.js';
import { RemoteChatNotFound, type RemoteChats, type RemoteChatWatch } from '../remote-chats.js';
import { pairedLink, RemotePhone } from './remote-phone.js';

const PAGE = { chatId: 'c1', provider: 'codex' as const, total: 2, from: 0, events: [], live: true, running: false };

function fakeChats(): RemoteChats & { [K in keyof RemoteChats]: ReturnType<typeof vi.fn> } {
  return {
    info: vi.fn(async () => ({ hostName: 'Desk', newChat: { providers: ['claude', 'codex'], approvalMode: 'ask', vaults: [] } })),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(async () => PAGE),
    send: vi.fn(async () => {}),
    start: vi.fn(async () => ({ chatId: 'new-chat' })),
    watch: vi.fn(),
  } as never;
}

function world(opts: { signedIn?: boolean } = {}) {
  const { link, phoneKey } = pairedLink();
  const chats = fakeChats();
  const sent: Buffer[] = [];
  const logged: RemoteActionEntry[] = [];
  const state = { signedIn: opts.signedIn ?? true };
  let clock = 1000;
  const host = new HostLink(link, {
    chats,
    send: (frames) => sent.push(...frames),
    log: (entry) => logged.push(entry),
    signedIn: () => state.signedIn,
    now: () => (clock += 5),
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
  return { host, link, phone, phoneKey, chats, sent, logged, state, take, connect, ask };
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
    expect(w.logged).toEqual([
      { remoteName: "Sam's iPhone", request: 'chats.list', chatId: null, result: 'ran', errorCode: null, at: 1005, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.send', chatId: 'c1', result: 'ran', errorCode: null, at: 1015, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.start', chatId: 'new-chat', result: 'ran', errorCode: null, at: 1025, durationMs: 5 },
      { remoteName: "Sam's iPhone", request: 'chat.read', chatId: 'gone', result: 'failed', errorCode: 'NOT_FOUND', at: 1035, durationMs: 5 },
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
    const failing = new HostLink(w.link, { chats: w.chats, send: (f) => w.sent.push(...f), log: () => { throw new TypeError('disk'); }, signedIn: () => true, now: () => 1 });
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
    w.host.drop();
    release();
    await pending;
    expect(late.watch.stop).toHaveBeenCalled();
  });
});
