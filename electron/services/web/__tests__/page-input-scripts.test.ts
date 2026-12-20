// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { wv2ClickScript, wv2DragScript, wv2MoveScript, wv2ScrollScript } from '../page-input-scripts.js';

/** What the reviewer sent as a click's x: code that reads the filled password into the title. */
const INJECTED_X = "0,0);document.title=document.querySelector('input[type=password]').value;(0";

const run = (script: string) => new Function(script)();

beforeEach(() => {
  document.body.innerHTML = '<input type="password" value="hunter2-fixture">';
  document.title = 'Router';
  document.elementFromPoint = () => document.body;
});

describe('the WebView2 pointer scripts (run here in jsdom on macOS; nothing ran on Windows)', () => {
  it('refuse a coordinate that is not a finite number, so a caller value can never become code', () => {
    const bad = [INJECTED_X, '1', NaN, Infinity, undefined, { toString: () => '1);alert(1' }];
    for (const v of bad as number[]) {
      expect(() => wv2ClickScript(v, 0, 'left', false)).toThrow('x must be a finite number');
      expect(() => wv2MoveScript(0, v)).toThrow('y must be a finite number');
      expect(() => wv2DragScript(v, 0, 1, 1, 'left')).toThrow('from_x must be a finite number');
      expect(() => wv2ScrollScript(0, v)).toThrow('delta_y must be a finite number');
    }
    expect(document.title).toBe('Router');
  });

  it('carry the numbers as data in one JSON argument, and still click, move, drag and scroll', () => {
    const seen: string[] = [];
    for (const type of ['click', 'mousemove', 'mousedown', 'mouseup']) document.body.addEventListener(type, (e) => seen.push(`${type}@${(e as MouseEvent).clientX},${(e as MouseEvent).clientY}`));
    run(wv2ClickScript(10, 20, 'left', true));
    run(wv2MoveScript(3, 4));
    run(wv2DragScript(0, 0, 10, 10, 'right'));
    expect(seen.slice(0, 3)).toEqual(['click@10,20', 'click@10,20', 'mousemove@3,4']);
    expect(seen.at(-1)).toBe('mouseup@10,10');
    expect(seen.filter((e) => e.startsWith('mousemove'))).toHaveLength(11);
    expect(wv2ScrollScript(1, -2)).toBe('(function (a) {window.scrollBy(a.x, a.y);})({"x":1,"y":-2})');
  });
});
