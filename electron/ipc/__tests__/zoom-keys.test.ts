// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { installZoomKeys, stepAppZoom, zoomKeyOf } from '../zoom-keys.js';

const key = (code: string, mods: { meta?: boolean; control?: boolean; alt?: boolean; key?: string } = {}, type = 'keyDown') =>
  ({ type, code, key: '', meta: false, control: false, alt: false, ...mods });

function fakeContents(factor = 1) {
  const emitter = new EventEmitter();
  let zoom = factor;
  return Object.assign(emitter, {
    getZoomFactor: () => zoom,
    setZoomFactor: vi.fn((f: number) => { zoom = f; }),
    send: vi.fn(),
  });
}

describe('zoomKeyOf', () => {
  it('reads Cmd with +, - and 0 on macOS', () => {
    expect(zoomKeyOf(key('Equal', { meta: true }), true)).toBe('in');
    expect(zoomKeyOf(key('NumpadAdd', { meta: true }), true)).toBe('in');
    expect(zoomKeyOf(key('Minus', { meta: true }), true)).toBe('out');
    expect(zoomKeyOf(key('Digit0', { meta: true }), true)).toBe('reset');
  });

  it('falls back to the character for other keyboard layouts', () => {
    expect(zoomKeyOf(key('BracketRight', { meta: true, key: '+' }), true)).toBe('in');
    expect(zoomKeyOf(key('Slash', { meta: true, key: '-' }), true)).toBe('out');
  });

  it('reads Ctrl instead of Cmd on Windows and Linux', () => {
    expect(zoomKeyOf(key('Equal', { control: true }), false)).toBe('in');
    expect(zoomKeyOf(key('Equal', { meta: true }), false)).toBeNull();
  });

  it('leaves other keys, key ups, Alt combos and Ctrl on macOS alone', () => {
    expect(zoomKeyOf(key('Minus', { control: true }), true)).toBeNull();
    expect(zoomKeyOf(key('Minus', { meta: true, alt: true }), true)).toBeNull();
    expect(zoomKeyOf(key('KeyA', { meta: true }), true)).toBeNull();
    expect(zoomKeyOf(key('Minus'), true)).toBeNull();
    expect(zoomKeyOf(key('Equal', { meta: true }, 'keyUp'), true)).toBeNull();
  });
});

describe('stepAppZoom', () => {
  it('steps by 0.05 within 0.75 to 1.5 and resets to 1, telling the page', () => {
    const contents = fakeContents(1.5);
    stepAppZoom(contents as never, 'in');
    expect(contents.getZoomFactor()).toBe(1.5);
    stepAppZoom(contents as never, 'out');
    expect(contents.getZoomFactor()).toBeCloseTo(1.45);
    stepAppZoom(contents as never, 'reset');
    expect(contents.getZoomFactor()).toBe(1);
    expect(contents.send).toHaveBeenLastCalledWith('zoom-factor-changed', 1);
  });
});

describe('installZoomKeys', () => {
  it('takes zoom keys from the page and the menu and zooms the window when app zoom is on', () => {
    const contents = fakeContents();
    installZoomKeys({ webContents: contents } as never, true, true);
    const zoomEvent = { preventDefault: vi.fn() };
    contents.emit('before-input-event', zoomEvent, key('Equal', { meta: true }));
    expect(zoomEvent.preventDefault).toHaveBeenCalled();
    expect(contents.getZoomFactor()).toBeCloseTo(1.05);

    const typing = { preventDefault: vi.fn() };
    contents.emit('before-input-event', typing, key('KeyA', { meta: true }));
    expect(typing.preventDefault).not.toHaveBeenCalled();
    expect(contents.getZoomFactor()).toBeCloseTo(1.05);
  });

  it('takes the keys but does not zoom when app zoom is off, as in packaged builds', () => {
    const contents = fakeContents();
    installZoomKeys({ webContents: contents } as never, false, true);
    const zoomEvent = { preventDefault: vi.fn() };
    contents.emit('before-input-event', zoomEvent, key('Equal', { meta: true }));
    expect(zoomEvent.preventDefault).toHaveBeenCalled();
    expect(contents.setZoomFactor).not.toHaveBeenCalled();
  });
});
