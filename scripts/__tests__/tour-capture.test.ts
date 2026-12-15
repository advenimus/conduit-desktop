// @vitest-environment node
// The tour clips' regions: the tour slot's size at 1:1 or 1.5:1, placed from an element's box, inside the window.
import { describe, it, expect } from 'vitest';

interface Box { x: number; y: number; w: number; h: number }
interface Place { zoom?: number; x?: 'center' | 'start' | 'end'; y?: 'center' | 'start' | 'end'; pad?: number; width?: number; height?: number }
const { regionAround, insetRegion, unionBox, REGION, TOUR_WIDTH, TOUR_HEIGHT } = (await import('../verify/lib/tour-capture.mjs' as string)) as {
  regionAround(box: Box, place?: Place): Box;
  insetRegion(box: Box, inset: number, place?: Place & { size?: { w: number; h: number } }): Box;
  unionBox(boxes: Box[]): Box;
  REGION: { w: number; h: number };
  TOUR_WIDTH: number;
  TOUR_HEIGHT: number;
};

describe('tour clip regions', () => {
  it('match the tour slot at 1:1 or 1.5:1 and nothing else', () => {
    const box = { x: 100, y: 100, w: 50, h: 20 };
    expect(regionAround(box)).toMatchObject({ w: REGION.w, h: REGION.h });
    expect(regionAround(box, { zoom: 1.5 })).toMatchObject({ w: REGION.w / 1.5, h: REGION.h / 1.5 });
    expect(() => regionAround(box, { zoom: 0.6 })).toThrow(/zoom/);
    expect(REGION.w / REGION.h).toBe(2);
  });

  it('is a recording window exactly one region wide, so a region never cuts a pane', () => {
    expect(TOUR_WIDTH).toBe(REGION.w);
    expect(TOUR_HEIGHT).toBeGreaterThan(REGION.h);
  });

  it('centres on the element, or lines up its start or end edge with a pad, inside the window', () => {
    const window = { width: 1440, height: 900 };
    expect(regionAround({ x: 700, y: 400, w: 40, h: 20 }, window)).toEqual({ x: 360, y: 230, w: 720, h: 360 });
    expect(regionAround({ x: 700, y: 400, w: 40, h: 20 }, { ...window, x: 'start', y: 'start', pad: 10 })).toEqual({ x: 690, y: 390, w: 720, h: 360 });
    expect(regionAround({ x: 1300, y: 800, w: 100, h: 60 }, { ...window, x: 'end', y: 'end' })).toEqual({ x: 696, y: 516, w: 720, h: 360 });
    expect(regionAround({ x: 0, y: 0, w: 10, h: 10 }, window)).toEqual({ x: 0, y: 0, w: 720, h: 360 });
  });

  it('frames several elements by the box around all of them', () => {
    expect(unionBox([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 5, w: 10, h: 10 }])).toEqual({ x: 10, y: 5, w: 100, h: 55 });
  });

  it.each([
    { x: 480, y: 0, w: 240, h: 640 },
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 100, y: 200, w: 500, h: 300 },
  ])('keeps the region around %o inside the tour window', (box) => {
    for (const zoom of [1, 1.5]) {
      const r = regionAround(box, { zoom, y: 'start' });
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(TOUR_WIDTH);
      expect(r.y + r.h).toBeLessThanOrEqual(TOUR_HEIGHT);
    }
  });

  it('keeps an inset of the app around the box, or refuses a crop that would sit flush', () => {
    const slot = { size: { w: 436, h: 245 }, width: 452, height: 780 };
    expect(insetRegion({ x: 24, y: 300, w: 404, h: 150 }, 16, slot)).toEqual({ x: 8, y: 252.5, w: 436, h: 245 });
    expect(() => insetRegion({ x: 24, y: 300, w: 432, h: 150 }, 16, slot)).toThrow(/under 16px at left/);
    expect(() => insetRegion({ x: 24, y: 300, w: 404, h: 230 }, 16, slot)).toThrow(/top/);
  });
});
