// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { RiskyTurns } from '../risky-turns.js';

const SESSION = {};
const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('turns of risky commands in one session', () => {
  it('go in the order they were asked for, and only one that waits says so', async () => {
    const turns = new RiskyTurns();
    const waits = vi.fn();
    const got: number[] = [];
    const ends = [1, 2, 3].map((n) => turns.take(SESSION, { waits }).then((end) => { got.push(n); return end; }));
    await settled();
    expect(got).toEqual([1]);
    expect(waits).toHaveBeenCalledTimes(2);
    (await ends[0]).end();
    await settled();
    expect(got).toEqual([1, 2]);
    (await ends[1]).end();
    (await ends[1]).end();
    await settled();
    expect(got).toEqual([1, 2, 3]);
  });

  it('pass over one that stopped waiting, and leave the one before it alone', async () => {
    const turns = new RiskyTurns();
    const stop = new AbortController();
    const first = await turns.take(SESSION);
    const stopped = turns.take(SESSION, { stopped: stop.signal });
    const last = vi.fn();
    void turns.take(SESSION).then(last);
    stop.abort();
    (await stopped).end();
    await settled();
    expect(last).not.toHaveBeenCalled();
    first.end();
    await settled();
    expect(last).toHaveBeenCalled();
  });

  it('never wait for another session', async () => {
    const turns = new RiskyTurns();
    await turns.take(SESSION);
    await turns.take({});
  });
});
