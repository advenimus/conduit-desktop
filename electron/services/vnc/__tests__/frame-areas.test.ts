import { describe, it, expect } from 'vitest';
import type { Rect, Update } from 'rfb2';
import { changedAreas } from '../frame-areas.js';

const pixels = (x: number, y: number, width: number, height: number) =>
  ({ type: 'pixels', x, y, width, height, encoding: 0, data: Buffer.alloc(0) }) as Rect;
const copy = (x: number, y: number, width: number, height: number) =>
  ({ type: 'copy', x, y, width, height, encoding: 1, src: { x: 0, y: 0 } }) as Rect;
const update = (...rects: Rect[]): Update => ({ rects });

describe('the parts of the screen a VNC update changed', () => {
  it('is each drawn or copied rect when they cover less than the screen', () => {
    expect(changedAreas(update(pixels(10, 20, 30, 40), copy(100, 100, 5, 5)), 800, 600)).toEqual([
      { x: 10, y: 20, width: 30, height: 40 },
      { x: 100, y: 100, width: 5, height: 5 },
    ]);
  });

  it('ignores rects that change no pixels, such as a cursor shape', () => {
    const cursor = { type: 'cursor', x: 0, y: 0, width: 16, height: 16, encoding: -239, rgba: Buffer.alloc(0) } as Rect;
    expect(changedAreas(update(cursor), 800, 600)).toEqual([]);
  });

  it('is the whole screen when the screen changed size', () => {
    const resized = { type: 'desktopSize', x: 0, y: 0, width: 1024, height: 768, encoding: -223 } as Rect;
    expect(changedAreas(update(resized, pixels(0, 0, 10, 10)), 1024, 768)).toEqual([{ x: 0, y: 0, width: 1024, height: 768 }]);
  });

  it('is the whole screen when the rects cover all of it', () => {
    expect(changedAreas(update(pixels(0, 0, 800, 300), pixels(0, 300, 800, 300)), 800, 600)).toEqual([{ x: 0, y: 0, width: 800, height: 600 }]);
  });

  it('keeps every area inside the screen', () => {
    expect(changedAreas(update(pixels(790, 590, 20, 20)), 800, 600)).toEqual([{ x: 790, y: 590, width: 10, height: 10 }]);
  });

  it('is one box around many small rects, so one update is not a flood of regions', () => {
    const many = Array.from({ length: 40 }, (_, i) => pixels(i * 10, 50, 2, 2));
    expect(changedAreas(update(...many), 800, 600)).toEqual([{ x: 0, y: 50, width: 392, height: 2 }]);
  });
});
