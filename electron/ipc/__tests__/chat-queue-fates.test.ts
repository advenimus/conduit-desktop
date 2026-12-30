// @vitest-environment node
// What becomes of words the user typed, whatever crosses their way: they are with the agent once, on
// the list, or back with the caller, and never two of these or none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, FAILED, deferred, settle, world } = await import('./chat-queue-world.js');
const { CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');

type World = ReturnType<typeof world>;
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };
const answered = (asked: Promise<unknown>) => asked.then((value) => ({ value }), (err: Error) => ({ refused: err.message }));
const listed = (w: World) => w.host.queue.list(CHAT).messages.map((m) => [m.text, m.state]);

describe('words sent now while the chat closes and the reply still stops', () => {
  const ENDS = {
    'the provider ends': (w: World) => w.provider().emit({ type: 'ended', message: 'Claude stopped working on this chat' }),
    'a vault lock pauses it': (w: World) => void w.host.pause(CHAT, LOCK),
    'it is archived': (w: World) => w.host.close(CHAT, 'archive'),
  };

  async function closing(end: (w: World) => void, stops: 'resolves' | 'throws') {
    const w = world();
    const claude = await w.replying();
    const stopping = deferred();
    claude.interrupt = async () => {
      await stopping.promise;
      if (stops === 'throws') throw new Error('Codex did not answer.');
    };
    const now = answered(w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' }));
    await settle();
    end(w);
    stopping.resolve();
    return { w, answer: await now };
  }

  it.each(Object.entries(ENDS).flatMap(([what, end]) => [[what, 'resolves', end], [what, 'throws', end]] as const))('are held on the list when %s and the stop %s', async (_what, stops, end) => {
    const { w, answer } = await closing(end, stops);
    expect(answer).toEqual({ value: { outcome: 'waiting' } });
    expect(listed(w)).toEqual([['Look at web-03', 'waiting']]);
    expect(w.host.queue.list(CHAT).held).toBe(true);
  });
});

describe('Send now on a message of a quiet chat that nobody knows was read', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each([
    [true, []],
    [false, ['Restart web-02']],
  ])('goes only when the provider does not have it (it has it: %s)', async (has, sent) => {
    const w: World = world({ reopen: async () => ({ point: { conversationId: 'session-1', model: null }, saved: w.events() }) });
    const claude = await w.replying();
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    await w.says('Restart web-02');
    claude.beginHandover()!.unsure();
    claude.end();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    w.opening.holds = async () => has;
    expect(await w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf('Restart web-02') })).toEqual({ outcome: 'sent' });
    await settle();
    expect(w.provider().sent).toEqual(sent);
    expect(w.events().filter((e) => e.type === 'user_message' && e.text === 'Restart web-02')).toHaveLength(1);
    expect(listed(w)).toEqual([]);
  });
});

describe('a send that settles after its chat was closed and opened again', () => {
  it('stays as closing left it, unsure, and neither holds nor ends anything in the chat as it is now', async () => {
    const w = world();
    const old = await w.replying();
    old.emit({ type: 'conversation', id: 'session-1', model: null });
    await w.says('Second');
    const start = deferred();
    old.startUp = start.promise;
    old.end();
    await settle();
    w.saved.sees.mockResolvedValue(true);
    w.host.pause(CHAT, LOCK);
    await w.ipc.invoke('chat_continue', { chatId: CHAT, text: 'Third' });
    await settle();
    await w.says('Fourth');
    const before = w.events().length;
    start.resolve();
    await settle();
    expect(w.events().slice(before)).toEqual([]);
    expect(await w.list()).toEqual({ held: false, messages: [['Second', 'unsure'], ['Fourth', 'waiting']] });
  });
});

describe('a message stopped before it went', () => {
  async function stoppedStart(w: World, text: string) {
    const start = deferred();
    w.provider().startUp = start.promise;
    const sent = answered(w.says(text));
    await settle();
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    start.resolve();
    await stopped;
    return sent;
  }

  it('is held in a chat rewound to before its first message: it began, and its hidden part is there', async () => {
    const w = world();
    (await w.replying()).end();
    await w.ipc.invoke('chat_rewind', { chatId: CHAT, messageId: 'm-1' });
    expect(await stoppedStart(w, 'Again')).toEqual({ value: { outcome: 'waiting' } });
    expect(await w.list()).toEqual({ held: true, messages: [['Again', 'waiting']] });
  });

  it('is held when it continues a saved chat the agent never got anything in', async () => {
    const w = world();
    w.host.start('claude');
    w.host.close(CHAT, 'archive');
    w.saved.sees.mockResolvedValue(true);
    const start = deferred();
    w.opening.startUp = start.promise;
    const continued = w.ipc.invoke('chat_continue', { chatId: CHAT, text: 'Go on' });
    await settle();
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    start.resolve();
    await Promise.all([continued, stopped]);
    expect(await w.list()).toEqual({ held: true, messages: [['Go on', 'waiting']] });
  });

  it('does not count as written from this computer', async () => {
    const takeBack = vi.fn();
    const w = world();
    Object.assign(w.deps, { sentFromHere: () => takeBack });
    w.host.start('claude');
    expect(await stoppedStart(w, 'Check the backups')).toEqual({ value: { outcome: 'stopped' } });
    expect(takeBack).toHaveBeenCalledOnce();
  });
});

describe('a new chat the window drops', () => {
  it('takes what waits in it along, so none of it is kept or can go', async () => {
    const w = world();
    w.host.start('claude');
    const start = deferred();
    w.provider().startUp = start.promise;
    const first = answered(w.says('Check the backups'));
    await settle();
    await w.says('Skip web-02');
    w.provider().refusal = new Error('Claude Code is not installed.');
    start.resolve();
    expect(await first).toEqual({ refused: 'Claude Code is not installed.' });
    expect(listed(w)).toEqual([['Skip web-02', 'waiting']]);
    await w.ipc.invoke('chat_close', { chatId: CHAT });
    await settle();
    expect(listed(w)).toEqual([]);
    expect(w.provider().sent).toEqual([]);
  });

  it('gives a message on its way back to its caller', async () => {
    const w = world();
    w.host.start('claude');
    const start = deferred();
    w.provider().startUp = start.promise;
    const first = answered(w.says('Check the backups'));
    await settle();
    await w.ipc.invoke('chat_close', { chatId: CHAT });
    start.resolve();
    expect(await first).toEqual({ refused: 'This chat was closed.' });
    expect(listed(w)).toEqual([]);
  });

  it('leaves the held messages of a chat that did begin', async () => {
    const w = world();
    await w.replying();
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_close', { chatId: CHAT });
    expect(listed(w)).toEqual([['Skip web-02', 'waiting']]);
  });
});

describe('Send now whose Stop fails after its message left', () => {
  it('leaves the message with the agent, also when the chat closed meanwhile', async () => {
    const w = world();
    const claude = await w.replying();
    const stopping = deferred();
    claude.interrupt = async () => {
      await stopping.promise;
      throw new Error('Codex did not answer.');
    };
    const now = answered(w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' }));
    await settle();
    const settles = deferred();
    claude.settles = settles.promise;
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Look at web-03']);
    w.host.close(CHAT, 'archive');
    stopping.resolve();
    await now;
    settles.resolve();
    await settle();
    expect(listed(w)).toEqual([]);
  });
});

describe('Send now while Continue still reads a chat that is open', () => {
  it('waits, held, when the chat then cannot open', async () => {
    const w = world();
    (await w.replying()).end();
    w.saved.sees.mockResolvedValue(true);
    w.opening.refusal = new Error('Claude could not start.');
    const starting = deferred();
    w.opening.wait = starting.promise;
    const continued = answered(w.ipc.invoke('chat_continue', { chatId: CHAT }));
    await Promise.resolve();
    const now = answered(w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' }));
    starting.resolve();
    expect(await continued).toEqual({ refused: 'Claude could not start.' });
    expect(await now).toEqual({ value: { outcome: 'waiting' } });
    expect(w.host.queue.list(CHAT).held).toBe(true);
    expect(listed(w)).toEqual([['Look at web-03', 'waiting']]);
  });

  it('goes first, and the words of Continue after it', async () => {
    const w = world();
    (await w.replying()).end();
    w.saved.sees.mockResolvedValue(true);
    const reading = deferred();
    const read = w.saved.read.getMockImplementation()!;
    w.saved.read.mockImplementation(async () => {
      await reading.promise;
      return read();
    });
    const continued = w.ipc.invoke('chat_continue', { chatId: CHAT, text: 'Go on' });
    await settle();
    expect(await w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' })).toEqual({ outcome: 'waiting' });
    reading.resolve();
    await continued;
    await settle();
    expect(listed(w)).toEqual([['Go on', 'waiting']]);
    w.provider().end();
    await settle();
    expect(w.provider().sent).toEqual(['Look at web-03', 'Go on']);
  });
});

describe('a message sent by itself to a free chat with messages that stay behind', () => {
  async function staysBehind(texts: string[]) {
    const w = world();
    const claude = await w.replying();
    for (const text of texts) await w.says(text);
    claude.beginHandover()!.unsure();
    claude.end();
    return w;
  }

  it('is not too long because of them', async () => {
    const w = await staysBehind(['a'.repeat(60_000)]);
    const long = 'b'.repeat(50_000);
    expect(await w.says(long)).toEqual({ outcome: 'sent' });
    expect(w.provider().sent[1]).toBe(long);
  });

  it.each(['chat_send', 'chat_send_now'])('is not one too many because of them: %s', async (channel) => {
    const w = await staysBehind(Array.from({ length: 20 }, (_, i) => `Check web-${i + 1}`));
    expect(await w.ipc.invoke(channel, { chatId: CHAT, text: 'Then mail me' })).toEqual({ outcome: 'sent' });
    expect(w.provider().sent[1]).toBe('Then mail me');
    expect(listed(w)).toHaveLength(20);
  });

  it('leaves a list that says it is on hold, since nothing on it goes by itself', async () => {
    const w = await staysBehind(['Skip web-02']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure']] });
    await w.says('Then mail me');
    expect((await w.list()).held).toBe(true);
    await w.says('And the logs');
    expect((await w.list()).held).toBe(false);
  });
});

describe('Stop on a reply whose end is not told yet', () => {
  it('tells it as stopped, not as the error it ended with, also when a vault locks before the Stop is through', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    const settles = deferred();
    claude.settles = settles.promise;
    const sent = w.says('Skip web-02');
    await settle();
    claude.end(FAILED);
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    w.host.pause(CHAT, LOCK);
    settles.resolve();
    await Promise.all([sent, stopped]);
    const told = w.events().slice(3);
    expect(told.map((e) => (e.type === 'turn_ended' ? e.outcome : e.type === 'notice' ? e.text : e.type))).toEqual(['done', 'Stopped', 'paused']);
  });
});
