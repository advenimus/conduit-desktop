// @vitest-environment node
// The tour videos' camera: every rect it frames is 16:9, inside the window, and holds what it frames.
import { describe, expect, it } from 'vitest';
import { frameAround, TOUR_HEIGHT, TOUR_WIDTH } from '../verify/lib/tour-capture.mjs';

describe('frameAround', () => {
  const boxes = [
    { x: 992, y: 0, w: 288, h: 300 },
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 400, y: 200, w: 500, h: 300 },
    { x: 0, y: 0, w: TOUR_WIDTH, h: TOUR_HEIGHT },
  ];

  it.each(boxes)('frames %o at 16:9 inside the window and around the box', (box) => {
    const r = frameAround(box, { pad: 20, minW: 560 });
    expect(r.w / r.h).toBeCloseTo(16 / 9, 6);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(TOUR_WIDTH + 1e-6);
    expect(r.y + r.h).toBeLessThanOrEqual(TOUR_HEIGHT + 1e-6);
    if (box.w + 40 <= TOUR_WIDTH && (box.h + 40) * (16 / 9) <= TOUR_WIDTH) {
      expect(r.x).toBeLessThanOrEqual(box.x);
      expect(r.x + r.w).toBeGreaterThanOrEqual(box.x + box.w);
    }
  });

  it('never zooms in past the minimum width', () => {
    expect(frameAround({ x: 600, y: 300, w: 4, h: 4 }, { minW: 560 }).w).toBe(560);
  });
});
