// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SLEEP_LOOK_MS, SLEPT_MS, systemWakes } from '../relay-resume.js';

function watched() {
  const clock = { wall: 1_000_000, mono: 0 };
  let tick: (() => void) | null = null;
  const wakes = systemWakes({
    wall: () => clock.wall,
    mono: () => clock.mono,
    every: (ms, fn) => {
      expect(ms).toBe(SLEEP_LOOK_MS);
      tick = fn;
      return () => {
        tick = null;
      };
    },
  });
  const heard: string[] = [];
  const stop = wakes.onResume(() => heard.push('wake'));
  /** Time passes while awake: both clocks move together. */
  const awake = (ms: number) => {
    clock.wall += ms;
    clock.mono += ms;
  };
  /** The computer sleeps: only the wall clock moves. */
  const asleep = (ms: number) => {
    clock.wall += ms;
  };
  return { wakes, heard, stop, awake, asleep, tick: () => tick?.(), ticking: () => tick !== null };
}

describe('seeing that the computer slept', () => {
  it('tells every link at the next look when wall time ran ahead of forward-only time', () => {
    const w = watched();
    w.awake(SLEEP_LOOK_MS);
    w.tick();
    expect(w.heard).toEqual([]);
    w.asleep(SLEPT_MS + 1);
    w.awake(SLEEP_LOOK_MS);
    w.tick();
    expect(w.heard).toEqual(['wake']);
    w.awake(SLEEP_LOOK_MS);
    w.tick();
    expect(w.heard).toEqual(['wake']);
  });

  it('takes a short slip of the wall clock for no sleep', () => {
    const w = watched();
    w.asleep(SLEPT_MS);
    w.wakes.look();
    expect(w.heard).toEqual([]);
  });

  it('counts a wake event once, not again at the next look', () => {
    const w = watched();
    w.asleep(60 * 60_000);
    w.wakes.resumed();
    w.wakes.look();
    expect(w.heard).toEqual(['wake']);
  });

  it('looks only while a link listens', () => {
    const w = watched();
    expect(w.ticking()).toBe(true);
    w.stop();
    expect(w.ticking()).toBe(false);
  });
});
