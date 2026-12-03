// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Bounds = { x: number; y: number; width: number; height: number };

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  readonly throttling: boolean[] = [];
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  captures: Array<() => Promise<unknown>> = [];
  readonly debuggerCalls: string[] = [];
  readonly debugger = {
    isAttached: () => false,
    attach: () => this.debuggerCalls.push('attach'),
    detach: () => this.debuggerCalls.push('detach'),
    sendCommand: async (method: string) => {
      this.debuggerCalls.push(method);
      return {};
    },
  };
  url = '';
  setBackgroundThrottling = (allowed: boolean) => {
    this.throttling.push(allowed);
  };
  setUserAgent = () => undefined;
  setWindowOpenHandler = () => undefined;
  isDestroyed = () => false;
  close = () => undefined;
  getURL = () => this.url;
  getTitle = () => '';
  loadURL = async (url: string) => {
    this.url = url;
  };
  capturePage = () => {
    const next = this.captures.shift();
    return (next ? next() : Promise.resolve(fakeImage())) as Promise<ReturnType<typeof fakeImage>>;
  };
}

function fakeImage() {
  return { isEmpty: () => false, toPNG: () => Buffer.from('png'), toJPEG: () => Buffer.from('jpeg') };
}

class FakeView {
  readonly webContents = new FakeWebContents();
  bounds: Bounds = { x: 0, y: 0, width: 0, height: 0 };
  readonly options: unknown;
  constructor(options?: unknown) {
    this.options = options;
    views.push(this);
  }
  setBounds(b: Bounds) {
    this.bounds = { ...b };
  }
  getBounds() {
    return this.bounds;
  }
}

class FakeWindow extends EventEmitter {
  destroyed = false;
  visible = true;
  readonly children: FakeView[] = [];
  readonly sent: Array<[string, unknown]> = [];
  readonly contentView = {
    addChildView: (v: FakeView) => {
      const at = this.children.indexOf(v);
      if (at >= 0) this.children.splice(at, 1);
      this.children.push(v);
    },
    removeChildView: (v: FakeView) => {
      const at = this.children.indexOf(v);
      if (at >= 0) this.children.splice(at, 1);
    },
  };
  readonly webContents = {
    send: (channel: string, payload: unknown) => this.sent.push([channel, payload]),
    getZoomFactor: () => 1,
  };
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  holds(view: FakeView) {
    return this.children.includes(view);
  }
}

const views: FakeView[] = [];

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app', isPackaged: false },
  session: { defaultSession: { on: () => undefined } },
  shell: {},
  BrowserWindow: class {},
  WebContentsView: FakeView,
}));
vi.mock('sharp', () => ({
  default: () => ({ png: () => ({ toBuffer: async () => Buffer.from('png') }), jpeg: () => ({ toBuffer: async () => Buffer.from('jpg') }), metadata: async () => ({ width: 1, height: 1 }) }),
}));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { WebSessionManager } = await import('../manager.js');

let main: FakeWindow | null;
let host: FakeWindow;
let manager: InstanceType<typeof WebSessionManager>;

beforeEach(() => {
  views.length = 0;
  main = new FakeWindow();
  host = new FakeWindow();
  manager = new WebSessionManager(() => main as never, { window: () => host as never });
});

const lastView = () => views[views.length - 1];

async function userOpens(url = 'https://app.example.com/'): Promise<{ sessionId: string; view: FakeView }> {
  const sessionId = manager.createSession(url);
  await manager.createWebview(sessionId, 300, 80, 900, 600);
  return { sessionId, view: lastView() };
}

describe('web views and the hidden session host', () => {
  it('turns background throttling off on a view after every load, not only at creation', async () => {
    const { view } = await userOpens();
    view.webContents.emit('did-finish-load');
    view.webContents.emit('did-finish-load');
    expect(view.webContents.throttling).toEqual([false, false]);
  });

  it('shows a view the user opens in the main window', async () => {
    const { view } = await userOpens();
    expect(main!.holds(view)).toBe(true);
    expect(host.holds(view)).toBe(false);
    expect(view.bounds).toEqual({ x: 300, y: 80, width: 900, height: 600 });
  });

  it('hands a hidden view back to the host at its own size', async () => {
    const { sessionId, view } = await userOpens();
    manager.hideSession(sessionId);
    expect(main!.holds(view)).toBe(false);
    expect(host.holds(view)).toBe(true);
    expect(view.bounds).toEqual({ x: 0, y: 0, width: 900, height: 600 });
  });

  it('hands the view back to the host after the screenshot that hides it', async () => {
    const { sessionId, view } = await userOpens();
    await manager.captureAndHide(sessionId);
    expect(host.holds(view)).toBe(true);
    expect(main!.holds(view)).toBe(false);
  });

  it('hands every view back to the host when all are hidden at once', async () => {
    const a = await userOpens();
    const b = await userOpens('https://other.example.com/');
    manager.hideAllSessions();
    expect(main!.children).toEqual([]);
    expect(host.holds(a.view) && host.holds(b.view)).toBe(true);
  });

  it('shows a view from the host again in the main window', async () => {
    const { sessionId, view } = await userOpens();
    manager.hideSession(sessionId);
    manager.showSession(sessionId);
    expect(main!.holds(view)).toBe(true);
    expect(host.holds(view)).toBe(false);
    expect(view.bounds).toEqual({ x: 300, y: 80, width: 900, height: 600 });
  });

  it('keeps a tab switched away from in the host', async () => {
    const { sessionId, view: first } = await userOpens();
    const second = manager.createTab(sessionId, 'https://app.example.com/two');
    const secondView = lastView();
    expect(host.holds(first)).toBe(true);
    expect(main!.holds(secondView)).toBe(true);
    manager.switchTab(sessionId, manager.getTabList(sessionId).tabs[0].id);
    expect(main!.holds(first)).toBe(true);
    expect(host.holds(secondView)).toBe(true);
    expect(second).not.toBe('');
  });

  it('opens a new tab of a session that is not on screen in the host', async () => {
    const { sessionId, view: first } = await userOpens();
    manager.hideSession(sessionId);
    manager.createTab(sessionId, 'https://app.example.com/two');
    expect(host.holds(first)).toBe(true);
    expect(host.holds(lastView())).toBe(true);
    expect(main!.children).toEqual([]);
  });

  it('opens a session no tab shows in the host, even with the main window open', async () => {
    const sessionId = manager.createSession('https://app.example.com/');
    await manager.createWebview(sessionId, 250, 40, 800, 600, { shown: false });
    expect(host.holds(lastView())).toBe(true);
    expect(main!.children).toEqual([]);
  });

  it('opens a session with no main window in the host, with its page handlers wired', async () => {
    main = null;
    const loaded: string[] = [];
    manager.onPageLoaded = (sessionId) => loaded.push(sessionId);
    const sessionId = manager.createSession('https://app.example.com/', undefined, undefined, 'entry-1');
    await manager.createWebview(sessionId, 250, 40, 800, 600, { shown: false });
    const view = lastView();
    expect(host.holds(view)).toBe(true);
    expect(view.bounds).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    view.webContents.emit('did-finish-load');
    expect(loaded).toEqual([sessionId]);
    expect(view.webContents.throttling).toEqual([false]);
  });

  it('closes a session held by the host', async () => {
    const { sessionId, view } = await userOpens();
    manager.hideSession(sessionId);
    manager.closeSession(sessionId);
    expect(host.holds(view)).toBe(false);
  });

  describe('when the main window hides, shows and closes', () => {
    it('moves the views on screen to the host while the window is hidden, and back when it shows', async () => {
      const shown = await userOpens();
      const hidden = await userOpens('https://other.example.com/');
      manager.hideSession(hidden.sessionId);
      manager.showSession(shown.sessionId);
      manager.watchMainWindow(main as never);

      manager.parkViewsOnScreen(main as never);
      expect(main!.children).toEqual([]);
      expect(host.holds(shown.view) && host.holds(hidden.view)).toBe(true);

      manager.showParkedViews(main as never);
      expect(main!.holds(shown.view)).toBe(true);
      expect(host.holds(hidden.view)).toBe(true);
      expect(shown.view.bounds).toEqual({ x: 300, y: 80, width: 900, height: 600 });
    });

    it('leaves views in place when the window only reports hidden because something covers it', async () => {
      const { view } = await userOpens();
      manager.watchMainWindow(main as never);
      main!.emit('hide');
      expect(main!.holds(view)).toBe(true);
    });

    it('keeps a view opened while the window is hidden in the host until the window shows', async () => {
      manager.watchMainWindow(main as never);
      main!.visible = false;
      manager.parkViewsOnScreen(main as never);
      const { view } = await userOpens();
      expect(host.holds(view)).toBe(true);
      expect(main!.children).toEqual([]);

      main!.visible = true;
      main!.emit('show');
      expect(main!.holds(view)).toBe(true);
    });

    it('shows the tab an agent switched to while the window was hidden', async () => {
      const { sessionId, view: first } = await userOpens();
      manager.createTab(sessionId, 'https://app.example.com/two');
      const second = lastView();
      manager.switchTab(sessionId, manager.getTabList(sessionId).tabs[0].id);
      manager.watchMainWindow(main as never);

      manager.parkViewsOnScreen(main as never);
      manager.switchTab(sessionId, manager.getTabList(sessionId).tabs[1].id);
      expect(main!.children).toEqual([]);
      main!.emit('show');
      expect(main!.holds(second)).toBe(true);
      expect(host.holds(first)).toBe(true);
    });

    it('does not bring back a session closed while the window was hidden', async () => {
      const { sessionId } = await userOpens();
      manager.watchMainWindow(main as never);
      manager.parkViewsOnScreen(main as never);
      manager.closeSession(sessionId);
      main!.emit('show');
      expect(main!.children).toEqual([]);
    });

    it('keeps every view alive in the host when the main window is destroyed', async () => {
      const { sessionId, view } = await userOpens();
      const old = main!;
      manager.watchMainWindow(old as never);
      old.destroyed = true;
      main = null;
      old.emit('closed');
      expect(host.holds(view)).toBe(true);
      expect(host.isDestroyed()).toBe(false);

      main = new FakeWindow();
      manager.watchMainWindow(main as never);
      main.emit('show');
      expect(main.children).toEqual([]);
      expect(manager.getUrl(sessionId)).toBe('https://app.example.com/');
    });
  });

  describe('with no session host (Windows and Linux keep today\'s behaviour)', () => {
    beforeEach(() => {
      manager = new WebSessionManager(() => main as never, null);
    });

    it('takes a hidden view out of the main window into no window', async () => {
      const { sessionId, view } = await userOpens();
      manager.hideSession(sessionId);
      expect(main!.children).toEqual([]);
      manager.showSession(sessionId);
      expect(main!.holds(view)).toBe(true);
    });

    it('leaves the view on screen in the window when it hides to the tray', async () => {
      const { view } = await userOpens();
      manager.parkViewsOnScreen(main as never);
      expect(main!.holds(view)).toBe(true);
    });

    it('still shows a view asked for while the window is hidden', async () => {
      main!.visible = false;
      const { view } = await userOpens();
      expect(main!.holds(view)).toBe(true);
    });
  });

  describe('screenshots', () => {
    it('retries once through the DevTools screenshot when the surface is not available', async () => {
      const { sessionId, view } = await userOpens();
      manager.hideSession(sessionId);
      view.webContents.captures = [() => Promise.reject(new Error('Current display surface not available for capture'))];
      const shot = await manager.screenshot(sessionId);
      expect(shot.image.length).toBeGreaterThan(0);
      expect(view.webContents.debuggerCalls).toContain('Page.captureScreenshot');
    });
  });

  describe('events', () => {
    it('reach the main window open now, not the one the view was made under', async () => {
      const { view } = await userOpens();
      const first = main!;
      first.destroyed = true;
      main = new FakeWindow();
      view.webContents.emit('page-title-updated', {}, 'Dashboard');
      expect(first.sent).toEqual([]);
      expect(main.sent.map(([channel]) => channel)).toContain('web:tab-title-changed');
    });

    it('are dropped quietly with no main window', async () => {
      const { view } = await userOpens();
      main = null;
      expect(() => view.webContents.emit('page-title-updated', {}, 'Dashboard')).not.toThrow();
    });
  });
});
