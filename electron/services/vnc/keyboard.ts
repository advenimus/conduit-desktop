/**
 * The user's own key presses on a VNC screen, from browser keyboard events to X11 keysym events.
 * The rules are the ones the old in-window viewer (noVNC) followed, so keys reach the server as before.
 */

import { charToKeysym } from './keysyms.js';

/** The parts of a browser KeyboardEvent the mapping reads. */
export interface DomKey {
  key: string;
  code: string;
  /** 0 standard, 1 left, 2 right, 3 numpad. */
  location?: number;
  metaKey?: boolean;
}

export type KeyPlatform = 'mac' | 'windows' | 'linux';

export interface KeysymEvent {
  keysym: number;
  down: boolean;
}

export function keyPlatform(platform: NodeJS.Platform): KeyPlatform {
  return platform === 'darwin' ? 'mac' : platform === 'win32' ? 'windows' : 'linux';
}

const K = {
  Alt_L: 0xffe9, Alt_R: 0xffea, Control_L: 0xffe3, Control_R: 0xffe4, Shift_L: 0xffe1, Shift_R: 0xffe2,
  Super_L: 0xffeb, Super_R: 0xffec, Meta_L: 0xffe7, Meta_R: 0xffe8, ISO_Level3_Shift: 0xfe03, Mode_switch: 0xff7e,
  Caps_Lock: 0xffe5, Num_Lock: 0xff7f, Scroll_Lock: 0xff14,
  Return: 0xff0d, KP_Enter: 0xff8d, Tab: 0xff09, space: 0x20, KP_Space: 0xff80,
  Down: 0xff54, KP_Down: 0xff99, Left: 0xff51, KP_Left: 0xff96, Right: 0xff53, KP_Right: 0xff98, Up: 0xff52, KP_Up: 0xff97,
  End: 0xff57, KP_End: 0xff9c, Home: 0xff50, KP_Home: 0xff95, Next: 0xff56, KP_Next: 0xff9b, Prior: 0xff55, KP_Prior: 0xff9a,
  BackSpace: 0xff08, Clear: 0xff0b, KP_Begin: 0xff9d, Delete: 0xffff, KP_Delete: 0xff9f, Insert: 0xff63, KP_Insert: 0xff9e,
  Redo: 0xff66, Undo: 0xff65, Cancel: 0xff69, Menu: 0xff67, Escape: 0xff1b, Execute: 0xff62, Find: 0xff68, Help: 0xff6a,
  Pause: 0xff13, Select: 0xff60, Print: 0xff61, Multi_key: 0xff20,
} as const;

/** [standard, left, right, numpad] keysyms of the keys that are not a character. */
const SPECIAL: Readonly<Record<string, readonly [number, number, number, number]>> = (() => {
  const table: Record<string, [number, number, number, number]> = {};
  const standard = (key: string, k: number) => (table[key] = [k, k, k, k]);
  const leftRight = (key: string, l: number, r: number) => (table[key] = [l, l, r, l]);
  const numpad = (key: string, k: number, kp: number) => (table[key] = [k, k, k, kp]);
  leftRight('Alt', K.Alt_L, K.Alt_R);
  standard('AltGraph', K.ISO_Level3_Shift);
  standard('CapsLock', K.Caps_Lock);
  leftRight('Control', K.Control_L, K.Control_R);
  leftRight('Meta', K.Super_L, K.Super_R);
  standard('NumLock', K.Num_Lock);
  standard('ScrollLock', K.Scroll_Lock);
  leftRight('Shift', K.Shift_L, K.Shift_R);
  numpad('Enter', K.Return, K.KP_Enter);
  standard('Tab', K.Tab);
  numpad(' ', K.space, K.KP_Space);
  numpad('ArrowDown', K.Down, K.KP_Down);
  numpad('ArrowLeft', K.Left, K.KP_Left);
  numpad('ArrowRight', K.Right, K.KP_Right);
  numpad('ArrowUp', K.Up, K.KP_Up);
  numpad('End', K.End, K.KP_End);
  numpad('Home', K.Home, K.KP_Home);
  numpad('PageDown', K.Next, K.KP_Next);
  numpad('PageUp', K.Prior, K.KP_Prior);
  standard('Backspace', K.BackSpace);
  numpad('Clear', K.Clear, K.KP_Begin);
  numpad('Delete', K.Delete, K.KP_Delete);
  numpad('Insert', K.Insert, K.KP_Insert);
  standard('Redo', K.Redo);
  standard('Undo', K.Undo);
  standard('Cancel', K.Cancel);
  standard('ContextMenu', K.Menu);
  standard('Escape', K.Escape);
  standard('Execute', K.Execute);
  standard('Find', K.Find);
  standard('Help', K.Help);
  standard('Pause', K.Pause);
  standard('Select', K.Select);
  standard('PrintScreen', K.Print);
  standard('Print', K.Print);
  standard('Compose', K.Multi_key);
  for (let n = 1; n <= 35; n++) standard(`F${n}`, 0xffbe + n - 1);
  return table;
})();

function keysymOf(e: DomKey): number | null {
  const { key } = e;
  if (key === 'Unidentified') return null;
  const special = SPECIAL[key];
  if (special) {
    let location = e.location ?? 0;
    // Safari reports the right Command key at location 0.
    if (key === 'Meta' && location === 0) location = 2;
    if (location < 0 || location > 3) location = 0;
    // Some browsers report Alt as Meta; the code still says which key it was.
    if (key === 'Meta' && e.code === 'AltLeft') return K.Meta_L;
    if (key === 'Meta' && e.code === 'AltRight') return K.Meta_R;
    // macOS has Clear where NumLock is; the remote end is likely not macOS.
    if (key === 'Clear' && e.code === 'NumLock') return K.Num_Lock;
    return special[location]!;
  }
  if ([...key].length !== 1) return null;
  const keysym = charToKeysym(key);
  return keysym === 0 ? null : keysym;
}

/** Alt behaves like AltGraph on macOS, so the keys are moved the way TigerVNC and RealVNC viewers move them. */
const MAC_KEYS: Readonly<Record<number, number>> = {
  [K.Super_L]: K.Alt_L,
  [K.Super_R]: K.Super_L,
  [K.Alt_L]: K.Mode_switch,
  [K.Alt_R]: K.ISO_Level3_Shift,
};

/** One screen's keyboard: it remembers which keys are down, so each goes up with the keysym it went down with. */
export class VncKeyboard {
  private readonly held = new Map<string, number>();

  constructor(private readonly platform: KeyPlatform) {}

  keyDown(e: DomKey): KeysymEvent[] {
    const mac = this.platform === 'mac';
    let keysym = keysymOf(e);
    if (keysym === null) return [];
    if (mac) keysym = MAC_KEYS[keysym] ?? keysym;
    keysym = this.held.get(e.code) ?? keysym;
    // macOS sends no release for a key pressed while Command is held, and only state changes for Caps Lock.
    if (mac && ((e.metaKey && e.code !== 'MetaLeft' && e.code !== 'MetaRight') || e.code === 'CapsLock')) {
      return [{ keysym, down: true }, { keysym, down: false }];
    }
    this.held.set(e.code, keysym);
    return [{ keysym, down: true }];
  }

  keyUp(e: DomKey): KeysymEvent[] {
    if (this.platform === 'mac' && e.code === 'CapsLock') {
      return [{ keysym: K.Caps_Lock, down: true }, { keysym: K.Caps_Lock, down: false }];
    }
    const out = this.release(e.code);
    // Windows sends no release for one Shift key while the other is down.
    if (this.platform === 'windows' && (e.code === 'ShiftLeft' || e.code === 'ShiftRight')) {
      out.push(...this.release('ShiftLeft'), ...this.release('ShiftRight'));
    }
    return out;
  }

  /** Every held key goes up, as when the screen loses focus. */
  releaseAll(): KeysymEvent[] {
    return [...this.held.keys()].flatMap((code) => this.release(code));
  }

  private release(code: string): KeysymEvent[] {
    const keysym = this.held.get(code);
    if (keysym === undefined) return [];
    this.held.delete(code);
    return [{ keysym, down: false }];
  }
}
