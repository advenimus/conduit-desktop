// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { MainWindowRef, surfaceMainWindow } from '../main-window.js';

class FakeWindow extends EventEmitter {
  destroyed = false;
  minimized = false;
  calls: string[] = [];
  constructor(readonly name: string) { super(); }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.calls.push('restore'); this.minimized = false; }
  show() { this.calls.push('show'); }
  focus() { this.calls.push('focus'); }
  destroy() { this.destroyed = true; this.emit('closed'); }
}

describe('the main window reference', () => {
  it('a second launch after the window was destroyed opens a new one and makes it the main window', () => {
    const ref = new MainWindowRef<FakeWindow>();
    const first = new FakeWindow('first');
    ref.set(first);
    first.destroy();

    const opened = surfaceMainWindow(ref, () => new FakeWindow('second'));

    expect(opened.name).toBe('second');
    expect(ref.get()).toBe(opened);
  });

  it('a second launch with the window still alive brings it forward and opens nothing', () => {
    const ref = new MainWindowRef<FakeWindow>();
    const win = new FakeWindow('main');
    win.minimized = true;
    ref.set(win);

    const shown = surfaceMainWindow(ref, () => { throw new Error('must not open a window'); });

    expect(shown).toBe(win);
    expect(win.calls).toEqual(['restore', 'show', 'focus']);
  });

  it('the old window closing late does not clear the new main window', () => {
    const ref = new MainWindowRef<FakeWindow>();
    const old = new FakeWindow('old');
    ref.set(old);
    const fresh = new FakeWindow('fresh');
    ref.set(fresh);

    old.destroy();

    expect(ref.get()).toBe(fresh);
  });

  it('reads as no window once the main window is destroyed', () => {
    const ref = new MainWindowRef<FakeWindow>();
    const win = new FakeWindow('main');
    ref.set(win);
    win.destroyed = true;
    expect(ref.get()).toBeNull();
  });
});
