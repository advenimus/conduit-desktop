// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keepAwakeWhile, type PowerBlocker } from '../keep-awake.js';

function blocker() {
  const calls: string[] = [];
  let next = 0;
  const live = new Set<number>();
  const fake: PowerBlocker = {
    start: (type) => {
      const id = ++next;
      live.add(id);
      calls.push(`start ${type}`);
      return id;
    },
    stop: (id) => {
      live.delete(id);
      calls.push(`stop ${id}`);
    },
  };
  return { fake, calls, live };
}

describe('keeping the computer awake while agent work runs', () => {
  it('holds one blocker that lets the display sleep while work runs, and lets go when the last of it ends', () => {
    const b = blocker();
    let working = 0;
    const awake = keepAwakeWhile(b.fake, () => working > 0);
    awake.update();
    expect(b.calls).toEqual([]);
    working = 2;
    awake.update();
    awake.update();
    working = 1;
    awake.update();
    expect(b.calls).toEqual(['start prevent-app-suspension']);
    working = 0;
    awake.update();
    expect(b.calls).toEqual(['start prevent-app-suspension', 'stop 1']);
    expect(b.live.size).toBe(0);
  });

  it('takes it again for the next work', () => {
    const b = blocker();
    let working = true;
    const awake = keepAwakeWhile(b.fake, () => working);
    awake.update();
    working = false;
    awake.update();
    working = true;
    awake.update();
    expect(b.calls).toEqual(['start prevent-app-suspension', 'stop 1', 'start prevent-app-suspension']);
  });

  it('lets go on stop, and holds nothing after, whatever runs', () => {
    const b = blocker();
    const awake = keepAwakeWhile(b.fake, () => true);
    awake.update();
    awake.stop();
    awake.update();
    expect(b.calls).toEqual(['start prevent-app-suspension', 'stop 1']);
    expect(b.live.size).toBe(0);
  });
});
