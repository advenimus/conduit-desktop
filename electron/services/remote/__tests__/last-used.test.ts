// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createLastUsedNotes, LAST_USED_EVERY_MS } from '../last-used.js';

function notes() {
  let t = 1_000;
  const written: string[] = [];
  const fail = { next: false };
  const n = createLastUsedNotes({
    now: () => t,
    write: async (linkId) => {
      written.push(linkId);
      if (fail.next) throw new Error('offline');
    },
  });
  return { n, written, fail, at: (ms: number) => (t = ms) };
}

describe("noting when a paired phone was last used", () => {
  it('is written on first use and at most once an hour after that, per link', async () => {
    const k = notes();
    k.n.used('a');
    k.n.used('a');
    k.n.used('b');
    k.at(1_000 + LAST_USED_EVERY_MS - 1);
    k.n.used('a');
    expect(k.written).toEqual(['a', 'b']);
    k.at(1_000 + LAST_USED_EVERY_MS);
    k.n.used('a');
    expect(k.written).toEqual(['a', 'b', 'a']);
    expect(LAST_USED_EVERY_MS).toBe(60 * 60_000);
  });

  it('does not ask again within the hour after a write that failed, and says only what kind of failure it was', async () => {
    const k = notes();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    k.fail.next = true;
    k.n.used('a');
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[remote] could not note when a paired phone was last used', { name: 'Error' }));
    k.n.used('a');
    expect(k.written).toEqual(['a']);
    warn.mockRestore();
  });

  it('forgets a link, so a phone paired again under it is noted at once', () => {
    const k = notes();
    k.n.used('a');
    k.n.forget('a');
    k.n.used('a');
    expect(k.written).toEqual(['a', 'a']);
  });
});
