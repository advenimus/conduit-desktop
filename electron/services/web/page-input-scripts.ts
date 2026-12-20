/**
 * The scripts that emulate pointer input in a WebView2 page, where Conduit can't send real input
 * events. A script's code is fixed; what the caller gives reaches it only as one JSON argument, and
 * every number must be finite, so no caller value can become code in the page.
 */

type Button = 'left' | 'right' | 'middle';

/** `value` when it is a finite number; throws otherwise. */
export function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be a finite number`);
  return value;
}

const buttonCode = (button: Button): number => (button === 'right' ? 2 : button === 'middle' ? 1 : 0);

/** The fixed `body` run with `args` as its only argument, given as JSON. */
function withArgs(body: string, args: Record<string, number>): string {
  return `(function (a) {${body}})(${JSON.stringify(args)})`;
}

export function wv2ClickScript(x: number, y: number, button: Button, doubleClick: boolean): string {
  return withArgs(
    "var el = document.elementFromPoint(a.x, a.y); if (!el) return;"
      + " for (var i = 0; i < a.count; i++) el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: a.x, clientY: a.y, button: a.button }));",
    { x: finite(x, 'x'), y: finite(y, 'y'), count: doubleClick === true ? 2 : 1, button: buttonCode(button) },
  );
}

export function wv2MoveScript(x: number, y: number): string {
  return withArgs(
    "var el = document.elementFromPoint(a.x, a.y); if (el) el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: a.x, clientY: a.y }));",
    { x: finite(x, 'x'), y: finite(y, 'y') },
  );
}

const DRAG_STEPS = 10;

export function wv2DragScript(fromX: number, fromY: number, toX: number, toY: number, button: Button): string {
  return withArgs(
    "var el = document.elementFromPoint(a.fromX, a.fromY); if (!el) return;"
      + ' var at = function (x, y) { return { bubbles: true, button: a.button, clientX: x, clientY: y }; };'
      + " el.dispatchEvent(new MouseEvent('mousedown', at(a.fromX, a.fromY)));"
      + ' for (var i = 1; i <= a.steps; i++) {'
      + '  var t = i / a.steps;'
      + "  el.dispatchEvent(new MouseEvent('mousemove', at(Math.round(a.fromX + (a.toX - a.fromX) * t), Math.round(a.fromY + (a.toY - a.fromY) * t))));"
      + ' }'
      + " el.dispatchEvent(new MouseEvent('mouseup', at(a.toX, a.toY)));",
    { fromX: finite(fromX, 'from_x'), fromY: finite(fromY, 'from_y'), toX: finite(toX, 'to_x'), toY: finite(toY, 'to_y'), button: buttonCode(button), steps: DRAG_STEPS },
  );
}

export function wv2ScrollScript(deltaX: number, deltaY: number): string {
  return withArgs('window.scrollBy(a.x, a.y);', { x: finite(deltaX, 'delta_x'), y: finite(deltaY, 'delta_y') });
}
