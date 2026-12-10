/**
 * Keys and mouse sent straight to a VNC server from the main process. Coordinates are framebuffer
 * pixels; key events carry the same keysyms the window's viewer sends.
 */

import { Keysyms, charToKeysym, keyToKeysym, needsShift } from './keysyms.js';

/** The part of an rfb2 client that sends input. */
export interface VncInputTarget {
  pointerEvent(x: number, y: number, buttons?: number): void;
  keyEvent(keysym: number, down?: boolean): void;
}

export type VncButton = 'left' | 'middle' | 'right';

const BUTTON_MASK: Readonly<Record<VncButton, number>> = { left: 1, middle: 2, right: 4 };

/** An unknown button name clicks the left button, as the window's viewer did. */
export function buttonMask(button: string | undefined): number {
  return button !== undefined && Object.hasOwn(BUTTON_MASK, button) ? BUTTON_MASK[button as VncButton] : BUTTON_MASK.left;
}

/** Browser `MouseEvent.buttons` (1 left, 2 right, 4 middle) as a VNC button mask (1 left, 2 middle, 4 right). */
export function maskFromBrowserButtons(buttons: number): number {
  const b = Number.isInteger(buttons) ? buttons : 0;
  return (b & 1 ? BUTTON_MASK.left : 0) | (b & 4 ? BUTTON_MASK.middle : 0) | (b & 2 ? BUTTON_MASK.right : 0);
}

export function click(target: VncInputTarget, x: number, y: number, button: string | undefined, double = false): void {
  const mask = buttonMask(button);
  target.pointerEvent(x, y, 0);
  for (let i = 0; i < (double ? 2 : 1); i++) {
    target.pointerEvent(x, y, mask);
    target.pointerEvent(x, y, 0);
  }
}

export function move(target: VncInputTarget, x: number, y: number): void {
  target.pointerEvent(x, y, 0);
}

const WHEEL = { up: 8, down: 16, left: 32, right: 64 } as const;

/** One wheel notch for each whole unit of `delta`: positive scrolls up (or left), negative down (or right). */
export function scroll(target: VncInputTarget, x: number, y: number, delta: number, vertical = true): void {
  const forward = delta > 0;
  const mask = vertical ? (forward ? WHEEL.up : WHEEL.down) : (forward ? WHEEL.left : WHEEL.right);
  const notches = Math.abs(Math.round(delta));
  for (let i = 0; i < notches; i++) {
    target.pointerEvent(x, y, mask);
    target.pointerEvent(x, y, 0);
  }
}

const DRAG_STEPS = 10;

export interface Point {
  x: number;
  y: number;
}

export function drag(target: VncInputTarget, from: Point, to: Point, button: string | undefined): void {
  const mask = buttonMask(button);
  target.pointerEvent(from.x, from.y, 0);
  target.pointerEvent(from.x, from.y, mask);
  for (let i = 1; i <= DRAG_STEPS; i++) {
    const t = i / DRAG_STEPS;
    target.pointerEvent(Math.round(from.x + (to.x - from.x) * t), Math.round(from.y + (to.y - from.y) * t), mask);
  }
  target.pointerEvent(to.x, to.y, 0);
}

function press(target: VncInputTarget, keysym: number): void {
  target.keyEvent(keysym, true);
  target.keyEvent(keysym, false);
}

export function typeText(target: VncInputTarget, text: string): void {
  for (const char of text) {
    const keysym = charToKeysym(char);
    if (keysym === 0) continue;
    const shifted = needsShift(char);
    if (shifted) target.keyEvent(Keysyms.Shift_L, true);
    press(target, keysym);
    if (shifted) target.keyEvent(Keysyms.Shift_L, false);
  }
}

const MODIFIER_KEYSYMS: ReadonlyArray<readonly [readonly string[], number]> = [
  [['ctrl', 'control'], Keysyms.Control_L],
  [['alt'], Keysyms.Alt_L],
  [['shift'], Keysyms.Shift_L],
  [['meta', 'win', 'super'], Keysyms.Meta_L],
];

/** The modifier keys named, in the order they go down; names it does not know are ignored. */
export function modifierKeysyms(modifiers: readonly string[]): number[] {
  const named = new Set(modifiers.map((m) => m.toLowerCase()));
  return MODIFIER_KEYSYMS.filter(([names]) => names.some((n) => named.has(n))).map(([, keysym]) => keysym);
}

export class UnknownKeyError extends Error {}

export type KeyAction = 'press' | 'down' | 'up';

/**
 * `press` holds the modifiers around one press of the key; `down` presses the modifiers and the
 * key and leaves them held; `up` lets the key and then the modifiers go.
 */
export function sendKey(target: VncInputTarget, key: string, modifiers: readonly string[], action: KeyAction = 'press'): void {
  const keysym = keyToKeysym(key);
  if (keysym === 0) throw new UnknownKeyError(`Unknown key: ${key}`);
  const held = modifierKeysyms(modifiers);
  if (action !== 'up') for (const m of held) target.keyEvent(m, true);
  if (action === 'press') press(target, keysym);
  else target.keyEvent(keysym, action === 'down');
  if (action !== 'down') for (const m of [...held].reverse()) target.keyEvent(m, false);
}
