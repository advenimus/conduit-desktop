// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { SessionHost, type HostWindowLike } from '../session-host.js';

class FakeHostWindow extends EventEmitter implements HostWindowLike {
  destroyed = false;
  readonly throttling: boolean[] = [];
  readonly webContents = Object.assign(new EventEmitter(), {
    setBackgroundThrottling: (allowed: boolean) => {
      this.throttling.push(allowed);
    },
  });
  isDestroyed = () => this.destroyed;

  tryClose(): boolean {
    let prevented = false;
    this.emit('close', { preventDefault: () => { prevented = true; } });
    if (!prevented) {
      this.destroyed = true;
      this.emit('closed');
    }
    return !prevented;
  }
}

function hostWith(opts: { quitting?: () => boolean } = {}) {
  const made: FakeHostWindow[] = [];
  const host = new SessionHost(() => {
    const win = new FakeHostWindow();
    made.push(win);
    return win;
  }, opts.quitting ?? (() => false));
  return { host, made };
}

describe('SessionHost', () => {
  it('makes no window until a view needs one, then keeps the same one', () => {
    const { host, made } = hostWith();
    expect(made).toHaveLength(0);
    const first = host.window();
    expect(host.window()).toBe(first);
    expect(made).toHaveLength(1);
  });

  it('turns background throttling off on its own page after every load', () => {
    const { host, made } = hostWith();
    host.window();
    made[0].webContents.emit('did-finish-load');
    made[0].webContents.emit('did-finish-load');
    expect(made[0].throttling).toEqual([false, false]);
  });

  it('stays open when something tries to close it while the app runs', () => {
    const { host, made } = hostWith();
    host.window();
    expect(made[0].tryClose()).toBe(false);
    expect(host.window()).toBe(made[0]);
  });

  it('closes when the app quits', () => {
    let quitting = false;
    const { host, made } = hostWith({ quitting: () => quitting });
    host.window();
    quitting = true;
    expect(made[0].tryClose()).toBe(true);
  });

  it('makes a new window if the old one was destroyed', () => {
    const { host, made } = hostWith();
    host.window();
    made[0].destroyed = true;
    const next = host.window();
    expect(next).toBe(made[1]);
  });

  it('reports whether it holds a window', () => {
    const { host } = hostWith();
    expect(host.existing()).toBeNull();
    const win = host.window();
    expect(host.existing()).toBe(win);
  });
});
