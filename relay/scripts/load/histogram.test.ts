// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Histogram } from './histogram.ts';

describe('Histogram', () => {
  it('reports percentiles within the bucket error of the true values', () => {
    const h = new Histogram();
    for (let ms = 1; ms <= 1000; ms += 1) h.record(ms);
    expect(h.count).toBe(1000);
    for (const [p, truth] of [[50, 500], [95, 950], [99, 990]] as const) {
      expect(Math.abs(h.percentile(p) - truth) / truth).toBeLessThan(0.06);
    }
  });

  it('keeps the exact max and gives zero for an empty histogram', () => {
    const h = new Histogram();
    expect(h.percentile(99)).toBe(0);
    h.record(3);
    h.record(250.5);
    expect(h.max).toBe(250.5);
  });

  it('merges a snapshot from another process into the same totals', () => {
    const a = new Histogram();
    const b = new Histogram();
    for (let i = 0; i < 90; i += 1) a.record(2);
    for (let i = 0; i < 10; i += 1) b.record(200);
    a.merge(b.snapshot());
    expect(a.count).toBe(100);
    expect(a.max).toBe(200);
    expect(a.percentile(50)).toBeLessThan(3);
    expect(a.percentile(99)).toBeGreaterThan(150);
  });

  it('clamps values outside the tracked range instead of dropping them', () => {
    const h = new Histogram();
    h.record(0);
    h.record(10 * 60 * 60 * 1000);
    expect(h.count).toBe(2);
    expect(h.percentile(100)).toBeGreaterThan(0);
  });

  it('ignores negative and non-finite values', () => {
    const h = new Histogram();
    h.record(-1);
    h.record(Number.NaN);
    expect(h.count).toBe(0);
  });
});
