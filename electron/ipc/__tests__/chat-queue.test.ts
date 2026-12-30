// @vitest-environment node
// Messages the user sends while a reply runs: they wait in the main process and go out when the
// reply ends, and Stop, a failure or a close keeps them until the user says so.
import { withDetails } from '../../services/chats/error-detail.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, DONE, FAILED, deferred, settle, world } = await import('./chat-queue-world.js');
const { CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');

type World = ReturnType<typeof world>;
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };

describe('messages sent while a reply runs', () => {
  it('go out as one, in order, once the reply ends and not before', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.says('Then mail me');
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02\n\nThen mail me']);
  });
});

describe('what waits when the next message cannot go', () => {
  it('is held when the reply ends in an error', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('is kept, held, and the chat says why when sending it fails', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.refusal = new Error('Claude Code is signed out.');
    claude.end();
    await settle();
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
    expect(w.events().at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: 'Your waiting messages were not sent. Claude Code is signed out.' });
    expect(w.host.isRunning(CHAT)).toBe(false);
  });

  it('keeps what the provider said about it apart, to show on request', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.refusal = new Error(withDetails('Codex could not start this reply', 'model overloaded'));
    claude.end();
    await settle();
    expect(w.events().at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: 'Your waiting messages were not sent. Codex could not start this reply', detail: 'model overloaded' });
  });

  it('leaves a message that could not be sent at once in the box, and what was held stays held', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    claude.refusal = new Error('Claude Code is signed out.');
    await expect(w.says('Go on')).rejects.toThrow('Claude Code is signed out.');
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it.each([
    ['the provider ends', (w: World) => w.provider().emit({ type: 'ended', message: 'Claude stopped working on this chat' })],
    ['the chat closes', (w: World) => w.host.close(CHAT)],
    ['the chat is archived', (w: World) => w.host.close(CHAT, 'archive')],
    ['a vault lock pauses the chat', (w: World) => w.host.pause(CHAT, LOCK)],
    ['every chat closes as the user signs out', (w: World) => w.host.closeAll()],
  ])('is held when %s', async (_what, end) => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    end(w);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(w.host.queue.list(CHAT)).toMatchObject({ held: true, messages: [{ text: 'Skip web-02', state: 'waiting' }] });
  });
});

describe('a message on its way', () => {
  async function onItsWay() {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    const start = deferred();
    claude.startUp = start.promise;
    claude.end();
    await vi.advanceTimersByTimeAsync(0);
    return { w, claude, start };
  }

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('keeps the chat from being rewound', async () => {
    const { w } = await onItsWay();
    await expect(w.ipc.invoke('chat_rewind', { chatId: CHAT, messageId: 'm-1' })).rejects.toThrow('Wait for the reply to finish, then rewind.');
  });

  it('keeps the provider from being stopped as idle', async () => {
    const { claude } = await onItsWay();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(claude.suspended).toBe(0);
  });
});

describe('a message written while the chat goes back to an earlier point', () => {
  async function goingBack() {
    const w = world();
    const claude = await w.replying('Check the backups');
    claude.end();
    const back = deferred();
    claude.rewind = () => back.promise;
    const rewound = w.ipc.invoke('chat_rewind', { chatId: CHAT, messageId: 'm-1' });
    await settle();
    return { w, claude, back, rewound };
  }

  it('waits, and goes once the chat is there', async () => {
    const { w, claude, back, rewound } = await goingBack();
    expect(await w.says('Skip web-02')).toEqual({ outcome: 'waiting' });
    expect(claude.sent).toEqual(['Check the backups']);
    back.resolve();
    await rewound;
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
    expect(w.events().slice(2).map((e) => e.type)).toEqual(['rewound', 'user_message']);
  });

  it('is refused from a phone', async () => {
    const { w, back, rewound } = await goingBack();
    await expect(w.host.send(CHAT, 'From the phone')).rejects.toThrow('A reply is still running in this chat.');
    back.resolve();
    await rewound;
  });
});

describe('a quiet chat', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('keeps its held messages while quiet, and Stop as it opens again sends none', async () => {
    const reading = deferred();
    const w: World = world({
      reopen: async () => {
        await reading.promise;
        return { point: { conversationId: 'session-1', model: null }, saved: w.events() };
      },
    });
    const claude = await w.replying('Check the backups');
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(claude.suspended).toBe(1);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
    const sent = w.says('Go on');
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    reading.resolve();
    expect(await sent).toEqual({ outcome: 'waiting' });
    await stopped;
    expect(w.provider().sent).toEqual([]);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Go on', 'waiting']] });
    await w.says('Now');
    expect(w.provider().sent).toEqual(['Skip web-02\n\nGo on\n\nNow']);
  });
});

describe('a chat that closes while the next message is on its way', () => {
  async function onItsWay() {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    const start = deferred();
    claude.startUp = start.promise;
    claude.end();
    await settle();
    w.host.close(CHAT);
    return { w, claude, start };
  }

  it('holds it when the provider did not take it', async () => {
    const { w, claude, start } = await onItsWay();
    start.resolve();
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(w.host.queue.list(CHAT)).toMatchObject({ held: true, messages: [{ text: 'Skip web-02', state: 'waiting' }] });
  });

  it('is unsure of it when the provider took it and the chat could no longer show it', async () => {
    const { w, claude, start } = await onItsWay();
    claude.ignoresStop = true;
    start.resolve();
    await settle();
    expect(w.events().map((e) => e.type)).toEqual(['user_message', 'turn_ended']);
    expect(w.host.queue.list(CHAT)).toMatchObject({ held: true, messages: [{ text: 'Skip web-02', state: 'unsure' }] });
  });
});

describe('a chat that is deleted', () => {
  it('takes its waiting messages with it', async () => {
    const w = world();
    await w.replying();
    await w.says('Skip web-02');
    w.saved.sees.mockResolvedValue(true);
    await w.ipc.invoke('chat_delete', { chatId: CHAT });
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });
});

describe('Stop', () => {
  it('stops the reply, holds what waits and starts no reply for it', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(claude.running).toBe(false);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});

describe('Stop while a message is on its way', () => {
  it('gives the first message of a chat back to the box: the chat never began', async () => {
    const w = world();
    w.host.start('claude');
    const start = deferred();
    w.provider().startUp = start.promise;
    const sent = w.says('Check the backups');
    await w.says('Skip web-02');
    const refused = expect(sent).rejects.toThrow('The chat was stopped before the message was sent.');
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    start.resolve();
    await Promise.all([refused, stopped]);
    await settle();
    expect(w.provider().sent).toEqual([]);
    expect(w.host.isRunning(CHAT)).toBe(false);
    // The one behind it is still there for the window to put in the box too.
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('keeps a later message, held, when the provider was still starting', async () => {
    const w = world();
    const claude = await w.replying('Hello');
    claude.end();
    const start = deferred();
    w.provider().startUp = start.promise;
    const sent = w.says('Check the backups');
    await settle();
    expect(w.host.isRunning(CHAT)).toBe(true);
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    start.resolve();
    expect(await sent).toEqual({ outcome: 'waiting' });
    await stopped;
    await settle();
    expect(w.provider().sent).toEqual(['Hello']);
    expect(w.host.isRunning(CHAT)).toBe(false);
    expect(await w.list()).toEqual({ held: true, messages: [['Check the backups', 'waiting']] });
  });
});

describe('a message sent to a free chat', () => {
  it('is not among those waiting while it goes: only the held ones it takes along are', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    const start = deferred();
    claude.startUp = start.promise;
    const sent = w.says('Go on');
    await settle();
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'sending']] });
    start.resolve();
    await sent;
  });
});

describe('Stop as the next message is about to go', () => {
  it('sends nothing, and holds it, whether or not the provider heeds the stop', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    claude.ignoresStop = true;
    await w.says('Skip web-02');
    claude.end();
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('stops the reply of a message the provider took all the same', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.ignoresStop = true;
    const start = deferred();
    claude.startUp = start.promise;
    claude.end();
    await settle();
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    start.resolve();
    await stopped;
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
    expect(claude.running).toBe(false);
    expect(w.events().slice(-2)).toEqual([{ type: 'turn_ended', outcome: 'done' }, { type: 'notice', text: 'Stopped' }]);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });
});

describe('close calls', () => {
  it('sends a message written while the stopped one is still being called back, with that one ahead of it', async () => {
    const w = world();
    w.host.start('claude');
    const start = deferred();
    w.provider().startUp = start.promise;
    const first = w.says('Check the backups');
    const stopped = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    expect(await w.says('Only web-01')).toEqual({ outcome: 'waiting' });
    start.resolve();
    await Promise.all([first, stopped]);
    await settle();
    expect(w.provider().sent).toEqual(['Check the backups\n\nOnly web-01']);
    expect(w.provider().interrupted).toBe(0);
  });

  it('waits for a send to settle when its reply is over sooner', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    claude.end();
    const settled = deferred();
    claude.settles = settled.promise;
    const sent = w.says('Skip web-02');
    await settle();
    await w.says('Then mail me');
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
    expect(w.host.isRunning(CHAT)).toBe(true);
    claude.settles = null;
    settled.resolve();
    expect(await sent).toEqual({ outcome: 'sent' });
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02', 'Then mail me']);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it('sends once a provider that says the reply is over before it is free, as Codex does, is free', async () => {
    const w = world();
    const codex = await w.replying('Check the backups');
    await w.says('Skip web-02');
    codex.end(DONE, { late: true });
    await settle();
    expect(codex.sent).toEqual(['Check the backups', 'Skip web-02']);
  });

  it.each([
    ['just before', true],
    ['just after', false],
  ])('sends a message written %s the reply ends exactly once', async (_when, before) => {
    const w = world();
    const claude = await w.replying('Check the backups');
    if (!before) claude.end();
    const sent = w.says('Skip web-02');
    if (before) claude.end();
    await sent;
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });
});

describe('a chat with held messages', () => {
  it('sends them with the next message the user sends, in order', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    expect(await w.says('Go on with web-03')).toEqual({ outcome: 'sent' });
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02\n\nGo on with web-03']);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });
});

describe('taking and removing a waiting message', () => {
  it('gives its words back and sends the rest', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.says('Then mail me');
    await w.says('And the logs');
    expect(await w.ipc.invoke('chat_queue_take', { chatId: CHAT, id: await w.idOf('Skip web-02') })).toEqual({ text: 'Skip web-02' });
    await w.ipc.invoke('chat_queue_remove', { chatId: CHAT, id: await w.idOf('And the logs') });
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me']);
  });

  it('gives a message to the first who asks and tells the other it is gone', async () => {
    const w = world();
    await w.replying('Check the backups');
    await w.says('Skip web-02');
    const id = await w.idOf('Skip web-02');
    const both = await Promise.allSettled([w.ipc.invoke('chat_queue_take', { chatId: CHAT, id }), w.ipc.invoke('chat_queue_remove', { chatId: CHAT, id })]);
    expect(both).toEqual([
      { status: 'fulfilled', value: { text: 'Skip web-02' } },
      { status: 'rejected', reason: new Error('That message is not waiting any more.') },
    ]);
  });

  it('refuses one that is on its way', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    const id = await w.idOf('Skip web-02');
    const start = deferred();
    claude.startUp = start.promise;
    claude.end();
    await settle();
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'sending']] });
    for (const act of ['chat_queue_take', 'chat_queue_remove', 'chat_send_now']) {
      await expect(w.ipc.invoke(act, { chatId: CHAT, id })).rejects.toThrow('That message is already being sent.');
    }
    start.resolve();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
  });

  it('refuses a message that is not named', async () => {
    const w = world();
    await w.replying();
    for (const act of ['chat_queue_take', 'chat_queue_remove']) {
      await expect(w.ipc.invoke(act, { chatId: CHAT })).rejects.toThrow('No message was named.');
      await expect(w.ipc.invoke(act, { chatId: CHAT, id: 7 })).rejects.toThrow('No message was named.');
      await expect(w.ipc.invoke(act, {})).rejects.toThrow('No chat was named.');
    }
  });

  it('refuses a chat the account cannot see', async () => {
    const w = world();
    await w.replying();
    await w.says('Skip web-02');
    const id = await w.idOf('Skip web-02');
    w.host.close(CHAT);
    for (const act of ['chat_queue_list', 'chat_queue_take', 'chat_queue_remove', 'chat_send_now']) {
      await expect(w.ipc.invoke(act, { chatId: CHAT, id })).rejects.toThrow('This chat was not found.');
    }
    w.saved.sees.mockResolvedValue(true);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});

describe('the limits', () => {
  it('refuses a 21st message and says why', async () => {
    const w = world();
    await w.replying();
    for (let n = 1; n <= 20; n += 1) await w.says(`Message ${n}`);
    await expect(w.says('Message 21')).rejects.toThrow('20 messages are already waiting in this chat. Remove one, or wait until they are sent.');
    expect((await w.list()).messages).toHaveLength(20);
  });

  it('refuses a message that makes what waits too long to send as one, and takes one that just fits', async () => {
    const w = world();
    await w.replying();
    await w.says('a'.repeat(60_000));
    await expect(w.says('b'.repeat(39_999))).rejects.toThrow('The waiting messages are too long together. Shorten this one, or wait until they are sent.');
    // The blank line between the two counts.
    await w.says('b'.repeat(39_998));
    expect((await w.list()).messages).toHaveLength(2);
  });

  it('counts the held messages a new one takes along', async () => {
    const w = world();
    await w.replying();
    await w.says('a'.repeat(60_000));
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await expect(w.says('b'.repeat(39_999))).rejects.toThrow('The waiting messages are too long together.');
    expect((await w.list()).held).toBe(true);
  });

  it('puts no limit on a message sent by itself to a free chat', async () => {
    const w = world();
    const claude = await w.replying();
    claude.end();
    await w.says('a'.repeat(100_001));
    expect(claude.sent[1]).toHaveLength(100_001);
  });
});

describe('Send now', () => {
  const sendNow = async (w: World, text: string) => w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf(text) });

  it('stops the reply and sends that message alone; the others wait for the end of its reply', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.says('Stop at once');
    await sendNow(w, 'Stop at once');
    await settle();
    expect(claude.interrupted).toBe(1);
    expect(claude.sent).toEqual(['Check the backups', 'Stop at once']);
    expect(w.events().map((e) => e.type)).toEqual(['user_message', 'turn_ended', 'notice', 'user_message']);
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Stop at once', 'Skip web-02']);
  });

  it('leaves held messages held', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.says('Then mail me');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    expect(await sendNow(w, 'Then mail me')).toEqual({ outcome: 'sent' });
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('does the same with words just typed, leaving held messages held', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' });
    await w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'No, web-04' });
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Look at web-03', 'No, web-04']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('shows the message as being sent until the reply has stopped, and Stop then keeps it', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.onStop = null;
    await sendNow(w, 'Skip web-02');
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'sending']] });
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('sends the last one picked when two are picked while the reply stops', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await w.says('Then mail me');
    claude.onStop = null;
    await sendNow(w, 'Skip web-02');
    await sendNow(w, 'Then mail me');
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me']);
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
  });

  it('goes ahead of a message still on its way, which waits again', async () => {
    const w = world();
    w.host.start('claude');
    const start = deferred();
    w.provider().startUp = start.promise;
    const first = w.says('Check the backups');
    await w.says('Skip web-02');
    const now = sendNow(w, 'Skip web-02');
    await settle();
    start.resolve();
    await Promise.all([first, now]);
    await settle();
    expect(w.provider().sent).toEqual(['Skip web-02']);
    w.provider().end();
    await settle();
    expect(w.provider().sent).toEqual(['Skip web-02', 'Check the backups']);
  });

  it('keeps the message as it was when the reply cannot be stopped, and typed words stay in the box', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.interrupt = async () => {
      throw new Error('Codex did not answer.');
    };
    await expect(sendNow(w, 'Skip web-02')).rejects.toThrow('Codex did not answer.');
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' })).rejects.toThrow('Codex did not answer.');
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
    expect(claude.sent).toEqual(['Check the backups']);
  });

  it('keeps typed words on the list when the reply stopped but they could not be sent', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    claude.refusal = new Error('Claude Code is signed out.');
    expect(await w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' })).toEqual({ outcome: 'waiting' });
    await settle();
    expect(await w.list()).toEqual({ held: true, messages: [['Look at web-03', 'waiting']] });
  });

  it('keeps typed words on the list when they failed before the stop was answered', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    claude.refusal = new Error('Claude Code is signed out.');
    const answered = deferred();
    claude.interrupt = async () => {
      claude.end();
      await answered.promise;
    };
    const sent = w.ipc.invoke('chat_send_now', { chatId: CHAT, text: 'Look at web-03' });
    await settle();
    answered.resolve();
    expect(await sent).toEqual({ outcome: 'waiting' });
    expect(await w.list()).toEqual({ held: true, messages: [['Look at web-03', 'waiting']] });
  });

  it('does not stop its own message when the one before it was taken and over already', async () => {
    const w = world();
    w.host.start('claude');
    const claude = w.provider();
    const settled = deferred();
    claude.settles = settled.promise;
    const first = w.says('Check the backups');
    await settle();
    await w.says('Skip web-02');
    const now = sendNow(w, 'Skip web-02');
    await settle();
    claude.end();
    claude.settles = null;
    settled.resolve();
    await Promise.all([first, now]);
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
    expect(claude.interrupted).toBe(0);
    expect(claude.running).toBe(true);
  });

  it('refuses a request that names neither a message nor words, or both', async () => {
    const w = world();
    await w.replying();
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT })).rejects.toThrow('The message is empty.');
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT, id: '' })).rejects.toThrow('No message was named.');
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT, id: 'x', text: 'y' })).rejects.toThrow('Name a waiting message or write one, not both.');
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT, id: 'gone' })).rejects.toThrow('That message is not waiting any more.');
  });
});

describe('whether the agent reads what waits during its reply', () => {
  const midReply = (w: World) => w.host.queue.list(CHAT).midReply;

  it('is as the provider says, told as it changes, and no longer so once the chat closed', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    expect(midReply(w)).toBeUndefined();
    const told: unknown[] = [];
    w.host.queue.onChange((_chatId, list) => told.push(list.midReply));
    claude.takesMidReply(true);
    claude.takesMidReply(true);
    expect(midReply(w)).toBe(true);
    expect(((await w.ipc.invoke('chat_queue_list', { chatId: CHAT })) as { midReply?: true }).midReply).toBe(true);
    claude.takesMidReply(false);
    claude.takesMidReply(true);
    expect(told).toEqual([true, undefined, true]);
    w.host.close(CHAT);
    expect(midReply(w)).toBeUndefined();
    claude.takesMidReply(true);
    expect(midReply(w)).toBeUndefined();
  });

  it('tells nothing while nothing waits', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    const told = vi.fn();
    w.host.queue.onChange(told);
    claude.takesMidReply(true);
    expect(told).not.toHaveBeenCalled();
    await w.says('Skip web-02');
    expect(told).toHaveBeenCalledWith(CHAT, expect.objectContaining({ midReply: true }));
  });
});

describe('the window', () => {
  it('is told the list on every change, and only then', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    const told: unknown[] = [];
    w.host.queue.onChange((chatId, { held, messages }) => told.push([chatId, held, messages.map((m) => [m.text, m.state])]));
    await w.says('Skip web-02');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await w.says('Go on');
    claude.end();
    await settle();
    await w.says('By itself');
    await w.says('After it');
    claude.end();
    await settle();
    expect(told).toEqual([
      [CHAT, false, [['Skip web-02', 'waiting']]],
      [CHAT, true, [['Skip web-02', 'waiting']]],
      [CHAT, false, [['Skip web-02', 'sending']]],
      [CHAT, false, []],
      [CHAT, false, [['After it', 'waiting']]],
      [CHAT, false, [['After it', 'sending']]],
      [CHAT, false, []],
    ]);
  });
});

describe('telling whether a chat works', () => {
  it('counts as working from one reply to the next, and tells each change', async () => {
    const working: boolean[] = [];
    const w: World = world({ workChanged: () => working.push(w.host.workingChats().length > 0) });
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    const atEnd: Array<{ goesOn: boolean; working: boolean }> = [];
    w.onEvent((event) => {
      if (event.type === 'turn_ended') atEnd.push({ goesOn: w.host.goesOn(CHAT), working: w.host.isWorking(CHAT) });
    });
    claude.end();
    expect(w.host.isWorking(CHAT)).toBe(true);
    expect(w.host.runningTurns()).toBe(1);
    await settle();
    claude.end();
    await settle();
    expect(atEnd).toEqual([{ goesOn: true, working: true }, { goesOn: false, working: false }]);
    expect(w.host.runningTurns()).toBe(0);
  });

  it('tells it when a message that was on its way did not go', async () => {
    const working: boolean[] = [];
    const w: World = world({ workChanged: () => working.push(w.host.workingChats().length > 0) });
    w.host.start('claude');
    w.provider().refusal = new Error('Claude Code is signed out.');
    await expect(w.says('Check the backups')).rejects.toThrow('signed out');
    expect(working).toEqual([true, false]);
  });
});
