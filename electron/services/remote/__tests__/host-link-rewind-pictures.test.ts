// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteChatNotFound } from '../remote-chats.js';
import { PICTURE_EVERY_MS } from '../session-pictures.js';
import { linkWorld } from './host-link-world.js';

const PLAN = { text: 'second', messages: 1, staysDone: [], sessions: [{ id: 's1', name: 'web-01' }] };
const SHOT = { kind: 'image', mediaType: 'image/jpeg', data: 'AAAA', width: 800, height: 600 } as const;
const NEXT_SHOT = { ...SHOT, data: 'BBBB' };

describe('rewinding a chat from a paired phone', () => {
  it('asks what a rewind would change, then rewinds through the chat, leaving its sessions open unless asked', async () => {
    const w = linkWorld();
    await w.connect();
    w.chats.rewindPlan.mockResolvedValueOnce(PLAN);
    expect(await w.ask('chat.rewind_plan', { chatId: 'c1', messageId: 'm2' }, 'p')).toEqual([{ v: 1, re: 'p', ok: true, result: PLAN }]);
    expect(w.chats.rewindPlan).toHaveBeenCalledWith('c1', 'm2');
    expect(await w.ask('chat.rewind', { chatId: 'c1', messageId: 'm2' }, 'r')).toEqual([{ v: 1, re: 'r', ok: true, result: {} }]);
    expect(w.chats.rewind).toHaveBeenLastCalledWith('c1', 'm2', false);
    await w.ask('chat.rewind', { chatId: 'c1', messageId: 'm1', closeSessions: true }, 'r2');
    expect(w.chats.rewind).toHaveBeenLastCalledWith('c1', 'm1', true);
    expect(w.logged.map((e) => [e.request, e.chatId, e.result])).toEqual([
      ['chat.rewind_plan', 'c1', 'ran'],
      ['chat.rewind', 'c1', 'ran'],
      ['chat.rewind', 'c1', 'ran'],
    ]);
  });

  it('rewinds once for a rewind sent again under the same id, after a reconnect too', async () => {
    const w = linkWorld();
    await w.connect();
    const first = await w.ask('chat.rewind', { chatId: 'c1', messageId: 'm2' }, 'same');
    await w.connect();
    expect(await w.ask('chat.rewind', { chatId: 'c1', messageId: 'm2' }, 'same')).toEqual(first);
    expect(w.chats.rewind).toHaveBeenCalledTimes(1);
  });

  it('passes on why the chat could not rewind, as the desktop says it', async () => {
    const w = linkWorld();
    await w.connect();
    w.chats.rewind.mockRejectedValueOnce(new Error('Wait for the reply to finish, then rewind.'));
    expect((await w.ask('chat.rewind', { chatId: 'c1', messageId: 'm2' }))[0]).toMatchObject({ ok: false, error: { code: 'failed', message: 'Wait for the reply to finish, then rewind.' } });
    w.chats.rewindPlan.mockRejectedValueOnce(new RemoteChatNotFound());
    expect((await w.ask('chat.rewind_plan', { chatId: 'c9', messageId: 'm2' }))[0]).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('the saved pictures of a chat on a paired phone', () => {
  it('sends one saved picture on request', async () => {
    const w = linkWorld();
    await w.connect();
    w.chats.picture.mockResolvedValueOnce({ kind: 'image', mediaType: 'image/png', data: 'iVBO' });
    expect(await w.ask('chat.picture', { chatId: 'c1', index: 7, image: 1 }, 'p')).toEqual([{ v: 1, re: 'p', ok: true, result: { kind: 'image', mediaType: 'image/png', data: 'iVBO' } }]);
    expect(w.chats.picture).toHaveBeenCalledWith('c1', 7, 1);
    expect(w.logged.map((e) => [e.request, e.chatId])).toEqual([['chat.picture', 'c1']]);
  });
});

describe("the pictures of a chat's sessions on a paired phone", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const owned = [{ sessionId: 's1', name: 'web-01', kind: 'screen' }, { sessionId: 's2', name: 'shell', kind: 'terminal' }];

  async function watching() {
    const w = linkWorld();
    await w.connect();
    w.chats.sessions.mockResolvedValue(owned);
    return w;
  }

  it("lists the sessions the chat owns", async () => {
    const w = await watching();
    expect(await w.ask('chat.sessions', { chatId: 'c1' }, 'l')).toEqual([{ v: 1, re: 'l', ok: true, result: { sessions: owned } }]);
    expect(w.chats.sessions).toHaveBeenCalledWith('c1');
  });

  it('sends a picture taken now, then a new one only while watched, and only when it changed', async () => {
    const w = await watching();
    w.chats.sessionPicture.mockResolvedValueOnce(SHOT).mockResolvedValueOnce(SHOT).mockResolvedValueOnce(NEXT_SHOT);
    const got = await w.ask('session.watch', { chatId: 'c1', sessionId: 's1', maxWidth: 640 }, 'w');
    await vi.advanceTimersByTimeAsync(0);
    expect([...got, ...w.take()]).toEqual([
      { v: 1, re: 'w', ok: true, result: {} },
      { v: 1, t: 'session.picture', chatId: 'c1', sessionId: 's1', picture: SHOT },
    ]);
    expect(w.chats.sessionPicture).toHaveBeenCalledWith('c1', 's1', 640);
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.take()).toEqual([]);
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.take()).toEqual([{ v: 1, t: 'session.picture', chatId: 'c1', sessionId: 's1', picture: NEXT_SHOT }]);
    expect(await w.ask('session.unwatch', { sessionId: 's1' }, 'u')).toEqual([{ v: 1, re: 'u', ok: true, result: {} }]);
    const taken = w.chats.sessionPicture.mock.calls.length;
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 5);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(taken);
    expect(w.take()).toEqual([]);
    expect(w.logged.map((e) => [e.request, e.chatId])).toEqual([['session.watch', 'c1'], ['session.unwatch', null]]);
  });

  it('takes no picture before the one before it is done', async () => {
    const w = await watching();
    let release!: () => void;
    w.chats.sessionPicture.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(SHOT))));
    await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(2);
  });

  it('sends nothing of a picture still being taken when the phone stopped watching', async () => {
    const w = await watching();
    let release!: () => void;
    w.chats.sessionPicture.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(SHOT))));
    await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await w.ask('session.unwatch', { sessionId: 's1' });
    release();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.take()).toEqual([]);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(1);
  });

  it('frees the place of a watch that ended because the session left the chat or this computer signed out', async () => {
    const w = await watching();
    w.chats.sessions.mockResolvedValue(['a', 'b', 'c', 'd', 'e'].map((sessionId) => ({ sessionId, name: sessionId, kind: 'web' })));
    w.chats.sessionPicture.mockImplementation(async (_chatId: string, sessionId: string) => (sessionId === 'a' ? 'gone' : SHOT));
    for (const sessionId of ['a', 'b', 'c']) await w.ask('session.watch', { chatId: 'c1', sessionId });
    await vi.advanceTimersByTimeAsync(0);
    expect((await w.ask('session.watch', { chatId: 'c1', sessionId: 'd' }))[0]).toMatchObject({ ok: true });
    w.state.signedIn = false;
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    w.state.signedIn = true;
    for (const sessionId of ['a', 'b', 'e']) expect((await w.ask('session.watch', { chatId: 'c1', sessionId }))[0]).toMatchObject({ ok: true });
  });

  it('never watches a session the chat does not own', async () => {
    const w = await watching();
    expect((await w.ask('session.watch', { chatId: 'c1', sessionId: 'other-chats-session' }))[0]).toMatchObject({
      ok: false,
      error: { code: 'not_found', message: 'This session is not one of this chat’s.' },
    });
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 2);
    expect(w.chats.sessionPicture).not.toHaveBeenCalled();
    w.chats.sessions.mockRejectedValueOnce(new RemoteChatNotFound());
    expect((await w.ask('session.watch', { chatId: 'theirs', sessionId: 's1' }))[0]).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(w.chats.sessionPicture).not.toHaveBeenCalled();
  });

  it('says once that a session left the chat, and stops watching it', async () => {
    const w = await watching();
    w.chats.sessionPicture.mockResolvedValueOnce(SHOT).mockResolvedValueOnce('gone');
    const answered = await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect([...answered, ...w.take()].slice(1)).toEqual([
      { v: 1, t: 'session.picture', chatId: 'c1', sessionId: 's1', picture: SHOT },
      { v: 1, t: 'session.picture', chatId: 'c1', sessionId: 's1', ended: true },
    ]);
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(2);
  });

  it('sends nothing while a session has no picture yet, and tries again', async () => {
    const w = await watching();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    w.chats.sessionPicture.mockResolvedValueOnce(null).mockRejectedValueOnce(new TypeError('not ready')).mockResolvedValueOnce(SHOT);
    const answered = await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect([...answered, ...w.take()]).toEqual([{ v: 1, re: expect.any(String), ok: true, result: {} }]);
    expect(warn).toHaveBeenCalledWith('[remote] a session picture could not be taken', { name: 'TypeError' });
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.take()).toEqual([{ v: 1, t: 'session.picture', chatId: 'c1', sessionId: 's1', picture: SHOT }]);
    warn.mockRestore();
  });

  it('watches at most three sessions at once; watching one again replaces its watch', async () => {
    const w = await watching();
    w.chats.sessions.mockResolvedValue(['a', 'b', 'c', 'd'].map((sessionId) => ({ sessionId, name: sessionId, kind: 'web' })));
    for (const sessionId of ['a', 'b', 'c']) expect((await w.ask('session.watch', { chatId: 'c1', sessionId }))[0]).toMatchObject({ ok: true });
    expect((await w.ask('session.watch', { chatId: 'c1', sessionId: 'd' }))[0]).toMatchObject({ ok: false, error: { code: 'refused', message: 'Watch at most 3 session pictures at once.' } });
    expect((await w.ask('session.watch', { chatId: 'c1', sessionId: 'a', maxWidth: 400 }))[0]).toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(0);
    w.chats.sessionPicture.mockClear();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.chats.sessionPicture.mock.calls.map((c) => c.slice(1)).sort()).toEqual([['a', 400], ['b', 1024], ['c', 1024]]);
    await w.ask('session.unwatch', { sessionId: 'b' });
    expect((await w.ask('session.watch', { chatId: 'c1', sessionId: 'd' }))[0]).toMatchObject({ ok: true });
  });

  it('keeps to three session pictures when the phone asks for more at once', async () => {
    const w = await watching();
    w.chats.sessions.mockResolvedValue(['a', 'b', 'c', 'd', 'e'].map((sessionId) => ({ sessionId, name: sessionId, kind: 'web' })));
    const answers = (await w.askTogether(['a', 'b', 'c', 'd', 'e'].map((sessionId) => ['session.watch', { chatId: 'c1', sessionId }]))).filter((m) => 're' in m);
    expect(answers.filter((m) => m.ok)).toHaveLength(3);
    expect(answers.filter((m) => !m.ok)).toEqual(Array(2).fill(expect.objectContaining({ error: { code: 'refused', message: 'Watch at most 3 session pictures at once.' } })));
    await vi.advanceTimersByTimeAsync(0);
    w.chats.sessionPicture.mockClear();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(3);
  });

  it('stops every session picture when the session ends or the relay link drops', async () => {
    const w = await watching();
    w.chats.sessionPicture.mockResolvedValue(SHOT);
    await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await w.connect();
    w.chats.sessionPicture.mockClear();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).not.toHaveBeenCalled();
    expect(w.take()).toEqual([]);
    await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    w.host.drop();
    w.chats.sessionPicture.mockClear();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).not.toHaveBeenCalled();
  });

  it('stops a session picture once this computer is signed out', async () => {
    const w = await watching();
    w.chats.sessionPicture.mockResolvedValue(SHOT);
    await w.ask('session.watch', { chatId: 'c1', sessionId: 's1' });
    await vi.advanceTimersByTimeAsync(0);
    w.take();
    w.state.signedIn = false;
    w.chats.sessionPicture.mockClear();
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).not.toHaveBeenCalled();
    expect(w.take()).toEqual([]);
  });
});
