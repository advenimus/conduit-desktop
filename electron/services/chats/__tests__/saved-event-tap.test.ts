// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../chat-events.js';
import { savedEventTap } from '../saved-event-tap.js';

const said = (text: string): ChatEvent => ({ type: 'user_message', text });

describe('telling listeners of each chat event as it is saved', () => {
  it('saves through the store and tells every listener, until it stops listening', async () => {
    const append = vi.fn(async (_chatId: string, _event: ChatEvent) => {});
    const tap = savedEventTap({ append, other: 1 });
    const heard: string[] = [];
    const stop = tap.onSaved((chatId, event) => heard.push(`${chatId}:${(event as { text: string }).text}`));
    await tap.store.append('c1', said('a'));
    stop();
    await tap.store.append('c1', said('b'));
    expect(append.mock.calls).toEqual([['c1', said('a')], ['c1', said('b')]]);
    expect(heard).toEqual(['c1:a']);
    expect(tap.store.other).toBe(1);
  });

  it('tells the others and saves when one listener fails, saying only what kind of failure it was', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const append = vi.fn(async (_chatId: string, _event: ChatEvent) => {});
    const tap = savedEventTap({ append });
    const heard: string[] = [];
    tap.onSaved(() => {
      throw new RangeError('boom');
    });
    tap.onSaved(() => {
      throw 'not an error';
    });
    tap.onSaved((chatId) => heard.push(chatId));
    await tap.store.append('c1', said('a'));
    expect(heard).toEqual(['c1']);
    expect(warn).toHaveBeenCalledWith('[chats] a saved event listener failed', { name: 'Error' });
    expect(append).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[chats] a saved event listener failed', { name: 'RangeError' });
    warn.mockRestore();
  });
});
