// @vitest-environment node
// A chat's waiting messages on a paired phone: the phone's session, the host link and the phone's
// chat actions over the real chat host, queue and saved chats.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { phonePushes, type PhonePush } from '../../services/remote/phone-push.js';
import type { RemoteActionEntry } from '../../services/remote/host-link.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { app, CHAT, removeFolders, VIEWER } = await import('./chat-queue-saved-world.js');
const { deferred, settle } = await import('./chat-queue-world.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { createRemoteChats } = await import('../remote-chats.js');
const { HostLink } = await import('../../services/remote/host-link.js');
const { pairedLink, RemotePhone } = await import('../../services/remote/__tests__/remote-phone.js');

type App = ReturnType<typeof app>;
type Phone = Awaited<ReturnType<typeof phoneOf>>;
interface Said {
  re?: string;
  t?: string;
  ok?: boolean;
  result?: unknown;
  error?: { code: string; message: string };
  chatId?: string;
  event?: { waitingIds?: string[] };
  held?: boolean;
  midReply?: boolean;
  messages?: Array<{ id: string; text: string; state: string; needsEdit: boolean; editable: boolean }>;
}

afterEach(() => {
  vi.restoreAllMocks();
  removeFolders();
});

/** A phone paired to the computer `a` runs on, in session. */
async function phoneOf(a: App) {
  const { link, phoneKey } = pairedLink();
  const remote = createRemoteChats({
    chat: a.deps,
    questions: () => [],
    answer: () => 'accepted',
    callKey: Buffer.alloc(32, 3),
    hostName: () => 'Desk',
    openVaults: () => [],
    onSaved: a.onSaved,
    sessionPictures: { owned: () => [], openName: () => null, take: async () => null },
    hostState: () => ({ needsUnlock: false, lockedVaults: [] }),
  });
  const sent: Buffer[] = [];
  const logged: RemoteActionEntry[] = [];
  const wrote: string[] = [];
  const host = new HostLink(link, {
    chats: remote,
    scheduled: { list: async () => [], setPaused: async () => [], runNow: async () => 'run' } as never,
    send: (frames) => sent.push(...frames),
    log: (entry) => logged.push(entry),
    signedIn: () => a.viewer.id !== null,
    planAllows: async () => true,
    now: () => 1000,
    wrote: (chatId) => wrote.push(chatId),
  });
  const phone = new RemotePhone(link, phoneKey);
  const open = async () => {
    await host.receive(phone.hello());
    phone.answer(sent.splice(0)[0]);
  };
  await open();
  /** Everything the phone got since it last looked. */
  const got = () => phone.read(sent.splice(0)) as Said[];
  const tell = async (t: string, args: Record<string, unknown> = {}, id?: string) => {
    for (const frame of phone.request(t, { chatId: CHAT, ...args }, id).frames) await host.receive(frame);
  };
  const ask = async (t: string, args: Record<string, unknown> = {}, id?: string) => {
    await tell(t, args, id);
    return got();
  };
  return { remote, host, open, got, tell, ask, logged, wrote };
}

const lists = (said: Said[]) => said.filter((m) => m.t === 'chat.queue').map(({ held, messages }) => [held, messages!.map((m) => [m.text, m.state])]);
const answerIn = (said: Said[]) => said.find((m) => m.re !== undefined)!;
const total = async (a: App) => (await a.saved.read(CHAT, VIEWER))!.events.length;

/** A chat with a reply running, these messages waiting, and a phone that watches it. */
async function watched(texts: string[], queue: Record<string, unknown> = { queue: true }) {
  const a = app();
  const claude = await a.replying('Check the backups');
  for (const text of texts) await a.says(text);
  const phone = await phoneOf(a);
  const first = await phone.ask('chat.watch', { from: await total(a), ...queue });
  return { a, claude, phone, first };
}

describe('a phone that watches a chat with its waiting messages', () => {
  it('gets the list right after the answer, and again when the computer removes one', async () => {
    const { a, phone, first } = await watched(['Skip web-02', 'Then mail me']);
    const id = await a.idOf('Skip web-02');
    expect(first.map((m) => m.t ?? 'answer')).toEqual(['answer', 'chat.queue']);
    expect(first[1]).toEqual({
      v: 1, t: 'chat.queue', chatId: CHAT, held: false, midReply: false,
      messages: [
        { id, text: 'Skip web-02', state: 'waiting', needsEdit: false, editable: true },
        { id: await a.idOf('Then mail me'), text: 'Then mail me', state: 'waiting', needsEdit: false, editable: true },
      ],
    });
    await a.ask('chat_queue_remove', { id });
    expect(lists(phone.got())).toEqual([[false, [['Then mail me', 'waiting']]]]);
  });

  it('gets an empty list too, which tells it that this computer can hold messages', async () => {
    const { a, phone, first } = await watched([]);
    expect(lists(first)).toEqual([[false, []]]);
    await a.says('Skip web-02');
    expect(lists(phone.got())).toEqual([[false, [['Skip web-02', 'waiting']]]]);
  });

  it('gets every change in order: held, on its way, gone, and whether the agent reads during its reply', async () => {
    const { a, claude, phone } = await watched(['Skip web-02']);
    claude.takesMidReply(true);
    expect(phone.got().map((m) => m.midReply)).toEqual([true]);
    await a.ask('chat_interrupt');
    await a.says('Go on');
    await a.says('And the logs');
    const handover = claude.beginHandover()!;
    handover.unsure();
    expect(lists(phone.got())).toEqual([
      [true, [['Skip web-02', 'waiting']]],
      [false, [['Skip web-02', 'sending']]],
      [false, []],
      [false, [['And the logs', 'waiting']]],
      [false, [['And the logs', 'sending']]],
      [true, [['And the logs', 'unsure']]],
    ]);
  });

  it('gets the message that names a waiting one before the list without it, sent or read during a reply', async () => {
    const { a, claude, phone } = await watched(['Skip web-02']);
    const sent = await a.idOf('Skip web-02');
    claude.end();
    await settle();
    await a.says('Then mail me');
    const read = await a.idOf('Then mail me');
    claude.beginHandover()!.read();
    const said = phone.got();
    for (const id of [sent, read]) {
      const named = said.findIndex((m) => m.t === 'chat.event' && m.event?.waitingIds?.includes(id) === true);
      const listed = said.map((m) => m.t === 'chat.queue' && m.messages!.some((row) => row.id === id)).lastIndexOf(true);
      const gone = said.findIndex((m, i) => i > listed && m.t === 'chat.queue');
      expect(named).toBeGreaterThan(-1);
      expect(named).toBeLessThan(gone);
    }
  });

  it('misses no change made while the watch was set up, and gets no older list after a newer one', async () => {
    const a = app();
    await a.replying('Check the backups');
    await a.says('One');
    const phone = await phoneOf(a);
    const from = await total(a);
    const load = a.host.queue.load.bind(a.host.queue);
    const loaded = deferred();
    vi.spyOn(a.host.queue, 'load').mockImplementation(async (chatId) => {
      await load(chatId);
      await loaded.promise;
    });
    const asked = phone.tell('chat.watch', { from, queue: true });
    await vi.waitFor(() => expect(a.host.queue.load).toHaveBeenCalled());
    await a.says('Two');
    expect(lists(phone.got())).toEqual([]);
    loaded.resolve();
    await asked;
    await a.says('Three');
    const said = phone.got();
    expect(said[0].re).toBeDefined();
    expect(lists(said)).toEqual([
      [false, [['One', 'waiting'], ['Two', 'waiting']]],
      [false, [['One', 'waiting'], ['Two', 'waiting'], ['Three', 'waiting']]],
    ]);
  });

  it('gets the messages of a chat that is not open, held, as they were kept', async () => {
    const before = app();
    await before.replying('Check the backups');
    await before.says('Skip web-02');
    await before.written();
    const a = before.restart();
    const phone = await phoneOf(a);
    const said = await phone.ask('chat.watch', { from: await total(a), queue: true });
    expect(lists(said)).toEqual([[true, [['Skip web-02', 'waiting']]]]);
  });

  it.each([
    ['it stops watching', async (_a: App, phone: Phone) => void (await phone.ask('chat.unwatch'))],
    ['its session ends', async (_a: App, phone: Phone) => {
      phone.host.drop();
      await phone.open();
    }],
    ['its plan lapsed', async (_a: App, phone: Phone) => phone.host.stopWatches()],
    ['another account signed in here', async (a: App) => void (a.viewer.id = 'user-2')],
  ])('gets no more once %s', async (_what, end) => {
    const { a, phone } = await watched(['Skip web-02']);
    await end(a, phone);
    a.host.queue.hold(CHAT);
    expect(phone.got()).toEqual([]);
  });

  it('starts no list for a watch that ended before it began to listen', async () => {
    const a = app();
    await a.replying('Check the backups');
    const { remote } = await phoneOf(a);
    const watch = await remote.watch(CHAT, true);
    watch.stop();
    const told = vi.fn();
    watch.listenQueue!(told);
    await a.says('Skip web-02');
    expect(told).not.toHaveBeenCalled();
  });

  it('gets each change once after it watched the chat again', async () => {
    const { a, phone } = await watched(['Skip web-02']);
    await phone.ask('chat.watch', { from: await total(a), queue: true });
    a.host.queue.hold(CHAT);
    expect(lists(phone.got())).toEqual([[true, [['Skip web-02', 'waiting']]]]);
  });

  it('gets nothing about another chat', async () => {
    const { a, phone } = await watched([]);
    a.host.queue.add('7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10', a.host.typed('Not yours to see'));
    expect(phone.got()).toEqual([]);
  });

  it('gets no list of a chat of another account, nor of one signed out while the list was read', async () => {
    const a = app();
    await a.replying('Check the backups');
    await a.says('Skip web-02');
    a.host.closeAll();
    const phone = await phoneOf(a);
    const from = await total(a);
    a.viewer.id = 'user-2';
    expect(await phone.ask('chat.watch', { from: 0, queue: true })).toMatchObject([{ ok: false, error: { code: 'not_found' } }]);
    a.viewer.id = VIEWER;
    const load = vi.spyOn(a.host.queue, 'load').mockImplementation(async () => void (a.viewer.id = 'user-2'));
    expect(await phone.ask('chat.watch', { from, queue: true })).toMatchObject([{ ok: false, error: { code: 'not_found' } }]);
    load.mockRestore();
    a.viewer.id = VIEWER;
    a.host.queue.hold(CHAT);
    a.host.queue.add(CHAT, a.host.typed('Later'));
    expect(phone.got()).toEqual([]);
  });

  it('gets words with secrets hidden, and a message that could not be checked without its words', async () => {
    const { a, phone } = await watched([]);
    a.scrub.fn = () => (text) => text.replaceAll('hunter2', '[secret]');
    await a.says('Log in with hunter2');
    expect(phone.got()[0].messages).toMatchObject([{ text: 'Log in with [secret]', editable: false }]);
    a.scrub.fn = () => {
      throw new Error('no key');
    };
    await a.says('Then mail me');
    expect(phone.got()[0].messages).toMatchObject([
      { text: '[not shown: could not be checked for secrets]', editable: false },
      { text: '[not shown: could not be checked for secrets]', editable: false },
    ]);
  });
});

describe('a password typed while its vault was open, once that vault locked', () => {
  const HIDE = (text: string) => text.replaceAll('hunter2', '[secret]');

  /** "Log in with hunter2" waits, the vault that knows the password has locked since, and a phone watches. */
  async function locked(...more: string[]) {
    const a = app({ scrub: () => HIDE });
    const claude = await a.replying('Check the backups');
    await a.says('Log in with hunter2');
    for (const text of more) await a.says(text);
    a.scrub.fn = () => null;
    const phone = await phoneOf(a);
    const said = await phone.ask('chat.watch', { from: await total(a), queue: true });
    const record = async () => JSON.stringify((await a.saved.read(CHAT, VIEWER))!.events);
    return { a, claude, phone, said, record };
  }

  it('stays hidden in the list a phone gets, where the message cannot be edited', async () => {
    const { a, phone, said } = await locked('Then mail me');
    expect(said[1].messages).toMatchObject([{ text: 'Log in with [secret]', editable: false }, { text: 'Then mail me', editable: true }]);
    await a.ask('chat_interrupt');
    expect(JSON.stringify(phone.got())).not.toContain('hunter2');
  });

  it('stays hidden in the chat, its search and what a phone gets once it went, while the agent got it as typed', async () => {
    const { a, claude, phone, record } = await locked('Then mail me');
    claude.end();
    await settle();
    await a.written();
    expect(claude.sent.at(-1)).toBe('Log in with hunter2\n\nThen mail me');
    expect(await record()).toContain('Log in with [secret]\\n\\nThen mail me');
    expect(await record()).not.toContain('hunter2');
    expect(JSON.stringify(phone.got())).not.toContain('hunter2');
    expect(await createChatSearch(a.saved).hits('hunter2', VIEWER)).toEqual([]);
  });

  it('stays hidden when the agent read it during a reply', async () => {
    const { a, claude, phone, record } = await locked();
    const handover = claude.beginHandover()!;
    expect(handover.text).toBe('Log in with hunter2');
    handover.read();
    await a.written();
    expect(await record()).toContain('"text":"Log in with [secret]","midReply":true');
    expect(await record()).not.toContain('hunter2');
    expect(JSON.stringify(phone.got())).not.toContain('hunter2');
  });

  it('stays hidden when the provider turns out to have read it, in the same run', async () => {
    const history = new Set<string>();
    const a = app({ scrub: () => HIDE, history });
    const claude = await a.replying('Check the backups');
    await a.says('Log in with hunter2');
    const handover = claude.beginHandover()!;
    history.add(handover.id);
    handover.unsure();
    claude.emit({ type: 'ended' });
    a.scrub.fn = () => null;
    await a.written();
    await a.ask('chat_continue');
    await settle();
    await a.written();
    const record = JSON.stringify((await a.saved.read(CHAT, VIEWER))!.events);
    expect(record).toContain('Log in with [secret]');
    expect(record).not.toContain('hunter2');
  });

  it('stays hidden in a paused chat that carries on with it', async () => {
    const { a, record } = await locked();
    a.host.pause(CHAT, { vault: { id: 'v-1', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] });
    await a.written();
    await a.ask('chat_continue', { text: 'Go on' });
    await settle();
    await a.written();
    expect(a.provider().sent[0]).toMatch(/Log in with hunter2\n\nGo on$/);
    expect(await record()).toContain('Log in with [secret]\\n\\nGo on');
    expect(await record()).not.toContain('hunter2');
  });

  it('stays hidden in a message sent straight whose vault locked while the provider started, and in the title', async () => {
    const a = app({ scrub: () => HIDE });
    a.host.start('claude');
    const start = deferred();
    a.provider().startUp = start.promise;
    const sent = a.says('Log in with hunter2');
    a.scrub.fn = () => null;
    start.resolve();
    await sent;
    await a.written();
    expect(a.provider().sent).toEqual(['Log in with hunter2']);
    const { chats } = await a.saved.list(VIEWER);
    expect(chats[0].title).toBe('Log in with [secret]');
    expect(JSON.stringify((await a.saved.read(CHAT, VIEWER))!.events)).not.toContain('hunter2');
  });

  it('stays hidden in what a phone is shown before it rewinds to that message', async () => {
    const { a, claude, phone } = await locked();
    claude.end();
    await settle();
    claude.end();
    await a.written();
    const plan = answerIn(await phone.ask('chat.rewind_plan', { messageId: 'm-2' })).result;
    expect(plan).toMatchObject({ text: 'Log in with [secret]' });
  });

  it('is hidden by a vault opened since, too', async () => {
    const a = app();
    await a.replying('Check the backups');
    await a.says('Log in with hunter2');
    a.scrub.fn = () => HIDE;
    const phone = await phoneOf(a);
    const said = await phone.ask('chat.watch', { from: await total(a), queue: true });
    expect(said[1].messages).toMatchObject([{ text: 'Log in with [secret]', editable: false }]);
    a.provider().end();
    await settle();
    await a.written();
    expect(JSON.stringify((await a.saved.read(CHAT, VIEWER))!.events)).not.toContain('hunter2');
  });
});

describe('a phone from before waiting messages', () => {
  it('gets no list, and its messages are refused while a reply runs and sent alone after', async () => {
    const { a, claude, phone, first } = await watched(['Skip web-02'], {});
    expect(first).toEqual([{ v: 1, re: expect.any(String), ok: true, result: { total: await total(a) } }]);
    expect(answerIn(await phone.ask('chat.send', { text: 'From the phone' })).error).toEqual({ code: 'failed', message: 'Wait for the reply before sending another message.' });
    await a.ask('chat_interrupt');
    phone.got();
    const said = await phone.ask('chat.send', { text: 'From the phone' });
    expect(answerIn(said).result).toEqual({});
    expect(said.map((m) => m.t ?? 'answer')).toEqual(['chat.event', 'answer']);
    expect(claude.sent).toEqual(['Check the backups', 'From the phone']);
    expect(await a.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});

describe("a message from a phone that shows the list", () => {
  it('waits while a reply runs, and goes when it ends', async () => {
    const { a, claude, phone } = await watched(['Skip web-02']);
    const said = await phone.ask('chat.send', { text: 'Then mail me', queue: true });
    expect(answerIn(said).result).toEqual({ outcome: 'waiting' });
    expect(lists(said)).toEqual([[false, [['Skip web-02', 'waiting'], ['Then mail me', 'waiting']]]]);
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02\n\nThen mail me']);
    expect(phone.wrote).toEqual([CHAT]);
    expect(await a.list()).toEqual({ held: false, messages: [] });
  });

  it('is told as replied once, when the last reply ends and not the one it waited for', async () => {
    const { a, claude, phone } = await watched([]);
    const pushed: PhonePush[] = [];
    const pushes = phonePushes({
      hostIds: () => ['host-1'],
      waiting: async () => 0,
      send: async (push) => (pushed.push(push), true),
      presence: { idleState: () => 'idle', idleSeconds: () => 999, onAway: () => () => {}, onResume: () => () => {} },
      goesOn: (chatId) => a.host.goesOn(chatId),
    });
    a.onSaved((chatId, event) => pushes.chatEvent(chatId, event));
    await phone.ask('chat.send', { text: 'Then mail me', queue: true });
    phone.wrote.forEach((chatId) => pushes.phoneWrote(chatId));
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me']);
    expect(pushed).toEqual([]);
    claude.end();
    await settle();
    expect(pushed).toEqual([{ kind: 'replied', chatId: CHAT, hostId: 'host-1', badge: 0 }]);
  });

  it('goes at once to a free chat, with the held ones ahead of it', async () => {
    const { a, claude, phone } = await watched(['Skip web-02']);
    await a.ask('chat_interrupt');
    expect(answerIn(await phone.ask('chat.send', { text: 'Go on', queue: true })).result).toEqual({ outcome: 'sent' });
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02\n\nGo on']);
  });

  it('opens a chat that is not open, with the held ones ahead of it', async () => {
    const before = app();
    const claude = await before.replying('Check the backups');
    await before.says('Skip web-02');
    await before.ask('chat_interrupt');
    claude.emit({ type: 'ended' });
    await before.written();
    const a = before.restart();
    const phone = await phoneOf(a);
    expect(answerIn(await phone.ask('chat.send', { text: 'Go on', queue: true })).result).toEqual({ outcome: 'sent' });
    expect(a.provider().sent).toEqual(['Skip web-02\n\nGo on']);
  });

  it('joins those waiting while the computer still opens the chat', async () => {
    const before = app();
    await before.replying('Check the backups');
    before.provider().end();
    await before.written();
    const opening = deferred();
    const a = before.restart({ opens: opening.promise });
    const phone = await phoneOf(a);
    const opened = a.ask('chat_continue');
    await vi.waitFor(() => expect(a.host.isContinuing(CHAT)).toBe(true));
    expect(answerIn(await phone.ask('chat.send', { text: 'From the phone', queue: true })).result).toEqual({ outcome: 'waiting' });
    opening.resolve();
    await opened;
    await settle();
    expect(a.provider().sent).toEqual(['From the phone']);
  });

  it('is refused with the words of the computer when it is one too many, and is not counted as written', async () => {
    const { phone } = await watched(Array.from({ length: 20 }, (_, i) => `Message ${i + 1}`));
    expect(answerIn(await phone.ask('chat.send', { text: 'Message 21', queue: true })).error).toEqual({
      code: 'failed',
      message: '20 messages are already waiting in this chat. Remove one, or wait until they are sent.',
    });
    expect(phone.wrote).toEqual([]);
  });
});

describe('a phone while the computer still opens the chat', () => {
  /** "Skip web-02" held in a chat a phone's message is opening, its provider not started yet. */
  async function stillOpening() {
    const before = app();
    const claude = await before.replying('Check the backups');
    await before.says('Skip web-02');
    await before.ask('chat_interrupt');
    claude.emit({ type: 'ended' });
    await before.written();
    const start = deferred();
    const a = before.restart({ opens: start.promise });
    const phone = await phoneOf(a);
    const id = await a.idOf('Skip web-02');
    const sending = phone.tell('chat.send', { text: 'Go on', queue: true }, 'go');
    await vi.waitFor(() => expect(a.host.isRunning(CHAT)).toBe(true));
    const answers: Said[] = [];
    const ask = async (t: string, args: Record<string, unknown> = {}) => {
      const said = await phone.ask(t, args, t);
      answers.push(...said);
      return said.find((m) => m.re === t)!;
    };
    const opened = async () => {
      start.resolve();
      await sending;
      await settle();
      return [...answers, ...phone.got()].find((m) => m.re === 'go')!;
    };
    return { a, id, ask, opened };
  }

  it('stops it: nothing goes, and its message is held with the others', async () => {
    const { a, ask, opened } = await stillOpening();
    expect(await ask('chat.stop')).toMatchObject({ ok: true });
    expect((await opened()).result).toEqual({ outcome: 'waiting' });
    expect(a.provider().sent).toEqual([]);
    expect(await a.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Go on', 'waiting']] });
  });

  it('archives it: it does not open, and its message is refused', async () => {
    const { a, ask, opened } = await stillOpening();
    expect(await ask('chat.mark', { archived: true })).toMatchObject({ ok: true });
    expect((await opened()).error).toEqual({ code: 'failed', message: 'This chat was closed.' });
    expect(a.host.isOpen(CHAT)).toBe(false);
    expect(await a.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('is told that the messages going along are being sent', async () => {
    const { a, id, ask, opened } = await stillOpening();
    expect((await ask('chat.queue_remove', { id })).error!.message).toBe('That message is already being sent.');
    expect((await ask('chat.queue_send_now', { id })).error!.message).toBe('This chat is already continuing.');
    await opened();
    expect(a.provider().sent).toEqual(['Skip web-02\n\nGo on']);
  });
});

describe('what a phone does to a waiting message', () => {
  it('removes it once, however often it asks under one id, and the computer sees it gone', async () => {
    const { a, phone } = await watched(['Skip web-02', 'Then mail me']);
    const id = await a.idOf('Skip web-02');
    const said = await phone.ask('chat.queue_remove', { id }, 'once');
    expect(answerIn(said)).toEqual({ v: 1, re: 'once', ok: true, result: {} });
    expect(lists(said)).toEqual([[false, [['Then mail me', 'waiting']]]]);
    expect(await phone.ask('chat.queue_remove', { id }, 'once')).toEqual([{ v: 1, re: 'once', ok: true, result: {} }]);
    expect((await a.list()).messages).toEqual([['Then mail me', 'waiting']]);
    expect(answerIn(await phone.ask('chat.queue_remove', { id })).error).toEqual({ code: 'failed', message: 'That message is not waiting any more.' });
  });

  it('sends it now, once, and is told how it stands', async () => {
    const { a, claude, phone } = await watched(['Skip web-02', 'Stop at once']);
    const id = await a.idOf('Stop at once');
    expect(answerIn(await phone.ask('chat.queue_send_now', { id }, 'now')).result).toEqual({ outcome: 'waiting' });
    await settle();
    expect(answerIn(await phone.ask('chat.queue_send_now', { id }, 'now')).result).toEqual({ outcome: 'waiting' });
    expect(claude.sent).toEqual(['Check the backups', 'Stop at once']);
    expect((await a.list()).messages).toEqual([['Skip web-02', 'waiting']]);
    expect(phone.wrote).toEqual([CHAT]);
  });

  it('is refused for one on its way, and for one that needs an edit first', async () => {
    const { a, claude, phone } = await watched(['Skip web-02']);
    const handover = claude.beginHandover()!;
    const id = await a.idOf('Skip web-02');
    for (const t of ['chat.queue_remove', 'chat.queue_send_now']) {
      expect(answerIn(await phone.ask(t, { id })).error).toEqual({ code: 'failed', message: 'That message is already being sent.' });
    }
    handover.notRead();

    const before = app({ scrub: () => (text) => text.replaceAll('hunter2', '[secret]') });
    await before.replying('Check the backups');
    await before.says('Log in with hunter2');
    await before.written();
    const after = before.restart();
    const other = await phoneOf(after);
    const [, list] = await other.ask('chat.watch', { from: await total(after), queue: true });
    expect(list.messages).toMatchObject([{ text: 'Log in with [secret]', needsEdit: true, editable: true }]);
    expect(answerIn(await other.ask('chat.queue_send_now', { id: list.messages![0].id })).error).toEqual({
      code: 'failed',
      message: 'A password was removed from this message. Edit it before sending.',
    });
  });

  it('is refused in a chat of another account, as a chat that is not there', async () => {
    const { a, phone } = await watched(['Skip web-02']);
    const id = await a.idOf('Skip web-02');
    a.host.closeAll();
    a.viewer.id = 'user-2';
    for (const [t, args] of [['chat.queue_remove', { id }], ['chat.queue_send_now', { id }], ['chat.send', { text: 'x', queue: true }]] as const) {
      expect(answerIn(await phone.ask(t, args)).error).toEqual({ code: 'not_found', message: 'This chat was not found.' });
    }
    a.viewer.id = VIEWER;
    expect((await a.list()).messages).toEqual([['Skip web-02', 'waiting']]);
    expect(phone.wrote).toEqual([]);
  });

  it('is written to the action log with its chat, and never its words', async () => {
    const { a, phone } = await watched(['Skip web-02', 'Then mail me']);
    await phone.ask('chat.queue_remove', { id: await a.idOf('Skip web-02') });
    await phone.ask('chat.queue_send_now', { id: 'gone' });
    await phone.ask('chat.send', { text: 'And the logs', queue: true });
    expect(phone.logged.map((e) => [e.request, e.chatId, e.result, e.errorCode])).toEqual([
      ['chat.watch', CHAT, 'ran', null],
      ['chat.queue_remove', CHAT, 'ran', null],
      ['chat.queue_send_now', CHAT, 'failed', 'FAILED'],
      ['chat.send', CHAT, 'ran', null],
    ]);
    expect(JSON.stringify(phone.logged)).not.toMatch(/web-02|mail|logs/);
  });
});
