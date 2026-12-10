import { describe, it, expect } from 'vitest';
import { VncKeyboard } from '../keyboard.js';

const down = (keysym: number) => ({ keysym, down: true });
const up = (keysym: number) => ({ keysym, down: false });

const SHIFT_L = 0xffe1;
const SHIFT_R = 0xffe2;
const CONTROL_L = 0xffe3;
const ALT_L = 0xffe9;
const SUPER_L = 0xffeb;
const MODE_SWITCH = 0xff7e;
const CAPS_LOCK = 0xffe5;
const RETURN = 0xff0d;
const KP_ENTER = 0xff8d;
const F13 = 0xffca;

describe('the user\'s keys on a VNC screen', () => {
  it('sends a character key as its keysym, down then up', () => {
    const kb = new VncKeyboard('linux');
    expect(kb.keyDown({ key: 'a', code: 'KeyA' })).toEqual([down(0x61)]);
    expect(kb.keyUp({ key: 'a', code: 'KeyA' })).toEqual([up(0x61)]);
  });

  it('lets a key go with the keysym it went down with, whatever the key reads as now', () => {
    const kb = new VncKeyboard('linux');
    kb.keyDown({ key: 'Shift', code: 'ShiftLeft', location: 1 });
    expect(kb.keyDown({ key: 'A', code: 'KeyA' })).toEqual([down(0x41)]);
    kb.keyUp({ key: 'Shift', code: 'ShiftLeft', location: 1 });
    expect(kb.keyUp({ key: 'a', code: 'KeyA' })).toEqual([up(0x41)]);
  });

  it('tells left and right modifiers apart, and the keypad Enter from Return', () => {
    const kb = new VncKeyboard('linux');
    expect(kb.keyDown({ key: 'Shift', code: 'ShiftRight', location: 2 })).toEqual([down(SHIFT_R)]);
    expect(kb.keyDown({ key: 'Enter', code: 'Enter', location: 0 })).toEqual([down(RETURN)]);
    expect(kb.keyDown({ key: 'Enter', code: 'NumpadEnter', location: 3 })).toEqual([down(KP_ENTER)]);
    expect(kb.keyDown({ key: 'F13', code: 'F13' })).toEqual([down(F13)]);
  });

  it('sends nothing for a key it cannot name, or a release of a key it never saw go down', () => {
    const kb = new VncKeyboard('linux');
    expect(kb.keyDown({ key: 'Unidentified', code: 'KeyQ' })).toEqual([]);
    expect(kb.keyDown({ key: 'Dead', code: 'KeyE' })).toEqual([]);
    expect(kb.keyUp({ key: 'b', code: 'KeyB' })).toEqual([]);
  });

  it('lets every held key go, as when the screen loses focus', () => {
    const kb = new VncKeyboard('linux');
    kb.keyDown({ key: 'Control', code: 'ControlLeft', location: 1 });
    kb.keyDown({ key: 'c', code: 'KeyC' });
    expect(kb.releaseAll()).toEqual([up(CONTROL_L), up(0x63)]);
    expect(kb.releaseAll()).toEqual([]);
  });

  it('on macOS sends Command as Alt and Option as Mode_switch, as TigerVNC and RealVNC viewers do', () => {
    const kb = new VncKeyboard('mac');
    expect(kb.keyDown({ key: 'Meta', code: 'MetaLeft', location: 1 })).toEqual([down(ALT_L)]);
    expect(kb.keyDown({ key: 'Alt', code: 'AltLeft', location: 1 })).toEqual([down(MODE_SWITCH)]);
    expect(new VncKeyboard('linux').keyDown({ key: 'Meta', code: 'MetaLeft', location: 1 })).toEqual([down(SUPER_L)]);
  });

  it('on macOS presses and releases a key held with Command at once, since macOS sends no release for it', () => {
    const kb = new VncKeyboard('mac');
    expect(kb.keyDown({ key: 'c', code: 'KeyC', metaKey: true })).toEqual([down(0x63), up(0x63)]);
    expect(kb.keyUp({ key: 'c', code: 'KeyC', metaKey: true })).toEqual([]);
  });

  it('on macOS turns each Caps Lock change into a press and release', () => {
    const kb = new VncKeyboard('mac');
    expect(kb.keyDown({ key: 'CapsLock', code: 'CapsLock' })).toEqual([down(CAPS_LOCK), up(CAPS_LOCK)]);
    expect(kb.keyUp({ key: 'CapsLock', code: 'CapsLock' })).toEqual([down(CAPS_LOCK), up(CAPS_LOCK)]);
  });

  it('on Windows lets both Shift keys go when one is released, since Windows drops the other release', () => {
    const kb = new VncKeyboard('windows');
    kb.keyDown({ key: 'Shift', code: 'ShiftLeft', location: 1 });
    kb.keyDown({ key: 'Shift', code: 'ShiftRight', location: 2 });
    expect(kb.keyUp({ key: 'Shift', code: 'ShiftLeft', location: 1 })).toEqual([up(SHIFT_L), up(SHIFT_R)]);
  });

  it('sends a non-Latin-1 character as its Unicode keysym', () => {
    expect(new VncKeyboard('linux').keyDown({ key: '€', code: 'KeyE' })).toEqual([down(0x010020ac)]);
  });
});
