// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteChatWatch } from '../remote-chats.js';
import { PICTURE_EVERY_MS } from '../session-pictures.js';
import { linkWorld } from './host-link-world.js';

const SHOT = { kind: 'image', mediaType: 'image/jpeg', data: 'AAAA', width: 800, height: 600 } as const;

function fakeWatch() {
  const watch: RemoteChatWatch & { stop: ReturnType<typeof vi.fn<() => void>> } = { events: [], listen: () => {}, stop: vi.fn<() => void>() };
  return watch;
}

/** A value the test hands over when it chooses, so a request can be caught half way. */
function later<T>() {
  let give!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (give = resolve));
  return { promise, give };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('a watch the phone stops before it was set up', () => {
  it('is stopped once it is set up, so it holds no place and sends nothing', async () => {
    const w = linkWorld();
    await w.connect();
    const slipped: ReturnType<typeof fakeWatch>[] = [];
    for (const chatId of ['c1', 'c2', 'c3', 'c4']) {
      const watch = fakeWatch();
      slipped.push(watch);
      const opening = later<RemoteChatWatch>();
      w.chats.watch.mockReturnValueOnce(opening.promise);
      const both = w.askTogether([
        ['chat.watch', { chatId, from: 0 }],
        ['chat.unwatch', { chatId }],
      ]);
      await tick();
      opening.give(watch);
      await both;
    }
    expect(slipped.map((watch) => watch.stop.mock.calls.length)).toEqual([1, 1, 1, 1]);
    for (const chatId of ['d1', 'd2', 'd3', 'd4']) {
      w.chats.watch.mockResolvedValueOnce(fakeWatch());
      expect((await w.ask('chat.watch', { chatId, from: 0 }))[0]).toMatchObject({ ok: true });
    }
  });

  it('is released when the link goes while it is still being set up', async () => {
    const w = linkWorld();
    await w.connect();
    const watch = fakeWatch();
    const opening = later<RemoteChatWatch>();
    w.chats.watch.mockReturnValueOnce(opening.promise);
    const asked = w.askTogether([['chat.watch', { chatId: 'c1', from: 0 }]]);
    await tick();
    w.host.drop();
    opening.give(watch);
    await asked;
    expect(watch.stop).toHaveBeenCalledTimes(1);
  });
});

describe('a session picture the phone stops watching before it was set up', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const owned = ['s1', 's2', 's3', 's4', 's5', 's6'].map((sessionId) => ({ sessionId, name: sessionId, kind: 'screen' }));

  it('is stopped right after its first picture, takes no more, and holds no place', async () => {
    const w = linkWorld();
    await w.connect();
    w.chats.sessionPicture.mockResolvedValue(SHOT);
    for (const sessionId of ['s1', 's2', 's3']) {
      const listing = later<typeof owned>();
      w.chats.sessions.mockReturnValueOnce(listing.promise);
      const both = w.askTogether([
        ['session.watch', { chatId: 'c1', sessionId }],
        ['session.unwatch', { sessionId }],
      ]);
      await vi.advanceTimersByTimeAsync(0);
      listing.give(owned);
      const answers = await both;
      expect(answers.filter((m) => 're' in m).map((m) => m.ok)).toEqual([true, true]);
    }
    await vi.advanceTimersByTimeAsync(PICTURE_EVERY_MS * 3);
    expect(w.chats.sessionPicture).toHaveBeenCalledTimes(3);
    expect(w.take()).toEqual([]);
    w.chats.sessions.mockResolvedValue(owned);
    for (const sessionId of ['s4', 's5', 's6']) expect((await w.ask('session.watch', { chatId: 'c1', sessionId }))[0]).toMatchObject({ ok: true });
  });
});
