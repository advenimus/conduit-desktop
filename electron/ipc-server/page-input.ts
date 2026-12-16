/**
 * Which agent input could carry what a page shows out of it: copy and cut keys (Ctrl+C, Cmd+C,
 * Ctrl+Insert, Shift+Delete), keys and clicks that select text (a selection is the clipboard on
 * Linux), the context menu, and drags. A plain click, typing, caret keys, scrolling and moving the
 * pointer select nothing and copy nothing.
 *
 * And which could paste the clipboard into a page: paste keys on every platform (Ctrl+V, Cmd+V,
 * Shift+Insert), the context menu (its key, Shift+F10, a right click), a middle click (the primary
 * selection on Linux), and drags (a drop).
 */

import { electronModifiersOf } from '../services/web/web-interaction.js';

/** Named keys that type, delete or move the caret without selecting. */
const PLAIN_KEYS = new Set([
  'enter', 'return', 'backspace', 'delete', 'escape', 'esc', 'space',
  'up', 'down', 'left', 'right', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  'home', 'end', 'pageup', 'pagedown',
]);

const CONTROL_CHARACTER = /\p{Cc}/u;

function isCharacter(key: string): boolean {
  return [...key].length === 1 && !CONTROL_CHARACTER.test(key);
}

/** Whether a key press may select, copy or cut page text, or open a menu that can. */
export function keyMayCarryOut(key: string, modifiers: readonly string[]): boolean {
  const mods = electronModifiersOf(modifiers);
  if (mods.some((m) => m !== 'shift')) return true;
  if (isCharacter(key)) return false;
  if (mods.includes('shift')) return true;
  return !PLAIN_KEYS.has(key.toLowerCase());
}

/** Context-menu keys, by the names a key press may give them. */
const MENU_KEYS = new Set(['contextmenu', 'apps', 'menu']);

/** Whether a key press may paste, or open a menu that can. */
export function keyMayPaste(key: string, modifiers: readonly string[]): boolean {
  const mods = electronModifiersOf(modifiers);
  const name = key.toLowerCase();
  if (name === 'v' && (mods.includes('control') || mods.includes('meta'))) return true;
  if (mods.includes('shift') && (name === 'insert' || name === 'f10')) return true;
  return MENU_KEYS.has(name);
}

type Payload = Record<string, unknown>;

function modifiersOf(payload: Payload): string[] {
  return Array.isArray(payload.modifiers) ? payload.modifiers.filter((m): m is string => typeof m === 'string') : [];
}

/** Whether an agent's input request may carry page content out of the page. */
export function inputMayCarryOut(type: string, payload: Payload): boolean {
  switch (type) {
    case 'WebSessionSendKey':
      return typeof payload.key !== 'string' || keyMayCarryOut(payload.key, modifiersOf(payload));
    case 'WebSessionClick':
      return (Boolean(payload.button) && payload.button !== 'left') || Boolean(payload.double_click);
    case 'WebSessionMouseDrag':
      return true;
    default:
      return false;
  }
}

/** Whether an agent's input request may paste the clipboard into a page. */
export function inputMayPaste(type: string, payload: Payload): boolean {
  switch (type) {
    case 'WebSessionSendKey':
      return typeof payload.key !== 'string' || keyMayPaste(payload.key, modifiersOf(payload));
    case 'WebSessionClick':
      return Boolean(payload.button) && payload.button !== 'left';
    case 'WebSessionMouseDrag':
      return true;
    default:
      return false;
  }
}
