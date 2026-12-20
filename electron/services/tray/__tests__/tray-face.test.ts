// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { trayFace, type TrayLike } from '../tray-face.js';

function fakeTray() {
  const calls: unknown[][] = [];
  const listeners = new Map<string, () => void>();
  const tray: TrayLike<string> = {
    setTitle: (t) => calls.push(['title', t]),
    setToolTip: (t) => calls.push(['tooltip', t]),
    setContextMenu: (m) => calls.push(['context-menu', m]),
    popUpContextMenu: (m) => calls.push(['pop-up', m]),
    on: (event, listener) => listeners.set(event, listener),
    isDestroyed: () => false,
  };
  return { tray, calls, rightClick: () => listeners.get('right-click')?.() };
}

const VIEW = { title: '2', toolTip: 'Conduit: 2 waiting for you', menu: 'menu-1' };

describe('the tray face on each system', () => {
  it('on macOS shows the count beside the icon and the menu on click', () => {
    const t = fakeTray();
    trayFace(t.tray, 'darwin').show(VIEW);
    expect(t.calls).toEqual([['title', '2'], ['tooltip', 'Conduit: 2 waiting for you'], ['context-menu', 'menu-1']]);
  });

  it('on Linux, which has no title beside the icon, puts the count in the tooltip and sets the menu the desktop shows', () => {
    const t = fakeTray();
    trayFace(t.tray, 'linux').show(VIEW);
    expect(t.calls).toEqual([['tooltip', 'Conduit: 2 waiting for you'], ['context-menu', 'menu-1']]);
  });

  it('on Windows keeps a left click for the window and pops the latest menu on a right click', () => {
    const t = fakeTray();
    const face = trayFace(t.tray, 'win32');
    face.show(VIEW);
    face.show({ ...VIEW, toolTip: 'Conduit', menu: 'menu-2' });
    t.rightClick();
    expect(t.calls).toEqual([['tooltip', 'Conduit: 2 waiting for you'], ['tooltip', 'Conduit'], ['pop-up', 'menu-2']]);
  });

  it.each(['darwin', 'linux', 'win32'] as const)('on %s a tray destroyed at quit is left alone by status changes that come after', (platform) => {
    const calls: unknown[][] = [];
    let destroyed = false;
    const use = (name: string) => (value: unknown) => {
      if (destroyed) throw new Error('Tray is destroyed');
      calls.push([name, value]);
    };
    const tray: TrayLike<string> = {
      setTitle: use('title'),
      setToolTip: use('tooltip'),
      setContextMenu: use('context-menu'),
      popUpContextMenu: use('pop-up'),
      on: () => undefined,
      isDestroyed: () => destroyed,
    };
    const face = trayFace(tray, platform);
    destroyed = true;
    expect(() => face.show(VIEW)).not.toThrow();
    expect(calls).toEqual([]);
  });

  it('on Windows a right click before any menu is built pops nothing', () => {
    const t = fakeTray();
    trayFace(t.tray, 'win32');
    t.rightClick();
    expect(t.calls).toEqual([]);
  });
});
