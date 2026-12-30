// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { LAG_RESOLUTION_MS, lagPastResolutionMs } from '../event-loop-lag.ts';

const ns = (ms: number) => ms * 1e6;

describe('lagPastResolutionMs', () => {
  it('reads an idle loop, whose samples land one resolution apart, as no lag', () => {
    expect(lagPastResolutionMs(ns(LAG_RESOLUTION_MS))).toBe(0);
    expect(lagPastResolutionMs(ns(LAG_RESOLUTION_MS + 0.4))).toBe(0);
  });

  it('reports only the delay past the sampling interval', () => {
    expect(lagPastResolutionMs(ns(LAG_RESOLUTION_MS + 35))).toBe(35);
  });

  it('never goes below zero when a sample comes early', () => {
    expect(lagPastResolutionMs(ns(LAG_RESOLUTION_MS - 5))).toBe(0);
  });
});
