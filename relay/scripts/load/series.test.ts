// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { median, slopePerHour } from './series.ts';

describe('slopePerHour', () => {
  it('finds the growth of a straight line in units an hour', () => {
    const points = Array.from({ length: 61 }, (_, i) => ({ atMs: i * 60_000, value: 100 + i * 0.5 }));
    expect(slopePerHour(points)).toBeCloseTo(30, 5);
  });

  it('is zero for a flat series and for too few points', () => {
    expect(slopePerHour([{ atMs: 0, value: 5 }, { atMs: 1000, value: 5 }, { atMs: 2000, value: 5 }])).toBe(0);
    expect(slopePerHour([{ atMs: 0, value: 5 }])).toBe(0);
  });
});

describe('median', () => {
  it('takes the middle of odd and even lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});
