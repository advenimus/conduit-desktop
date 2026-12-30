// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  destroyed = false;
  url = '';
  setBackgroundThrottling = () => undefined;
  setUserAgent = () => undefined;
  setWindowOpenHandler = () => undefined;
  isDestroyed = () => this.destroyed;
  getURL = () => this.url;
  getTitle = () => '';
  loadURL = async (url: string) => {
    this.url = url;
  };
  /** As in Electron: the page is gone before 'destroyed' is emitted, synchronously here. */
  close = () => {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('destroyed');
  };
}

class FakeView {
  readonly webContents = new FakeWebContents();
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  constructor() {
    views.push(this);
  }
  setBounds(b: typeof this.bounds) {
    this.bounds = { ...b };
  }
  getBounds() {
    return this.bounds;
  }
}

class FakeWindow extends EventEmitter {
  readonly children: FakeView[] = [];
  readonly sent: Array<[string, unknown]> = [];
  readonly contentView = {
    addChildView: (v: FakeView) => {
      if (!this.children.includes(v)) this.children.push(v);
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
  isDestroyed = () => false;
  isVisible = () => true;
}

const views: FakeView[] = [];

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app', isPackaged: false },
  session: { defaultSession: { on: () => undefined } },
  shell: {},
  BrowserWindow: class {},
  WebContentsView: FakeView,
}));
vi.mock('sharp', () => ({ default: () => ({}) }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { WebSessionManager } = await import('../manager.js');

let main: FakeWindow;
let manager: InstanceType<typeof WebSessionManager>;
let ended: string[];

beforeEach(() => {
  views.length = 0;
  main = new FakeWindow();
  const host = new FakeWindow();
  manager = new WebSessionManager(() => main as never, { window: () => host as never });
  ended = [];
  manager.onSessionEnded((id) => ended.push(id));
});

async function open(): Promise<{ sessionId: string; page: FakeWebContents }> {
  const sessionId = manager.createSession('https://app.example.com/');
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  return { sessionId, page: views[views.length - 1].webContents };
}

const statusOf = (sessionId: string) => manager.listSessions().find((s) => s.id === sessionId)?.state;

describe('web session ends', () => {
  it('reports a session whose only page closes itself, and tells the window why', async () => {
    const { sessionId, page } = await open();

    page.close();

    expect(ended).toEqual([sessionId]);
    expect(statusOf(sessionId)).toBe('disconnected');
    expect(main.sent).toContainEqual(['web:status', { sessionId, status: 'disconnected', error: 'The page closed itself.' }]);
  });

  it('a sub-tab whose page closes itself leaves the session open with its other tabs', async () => {
    const { sessionId, page } = await open();
    const second = manager.createTab(sessionId, 'https://app.example.com/second');
    const secondPage = views[views.length - 1].webContents;

    secondPage.close();

    expect(ended).toEqual([]);
    expect(manager.getTabList(sessionId).tabs.map((t) => t.id)).not.toContain(second);
    expect(statusOf(sessionId)).toBe('connected');
    expect(main.children.map((v) => v.webContents)).toEqual([page]);
  });

  it('reports a session closed by its user or an agent once, and closing its tabs is not the page closing itself', async () => {
    const { sessionId } = await open();
    const second = manager.createTab(sessionId, 'https://app.example.com/second');
    expect(manager.closeTab(sessionId, second)).toEqual({ lastTab: false });
    expect(ended).toEqual([]);

    manager.closeSession(sessionId);
    manager.closeSession(sessionId);

    expect(ended).toEqual([sessionId]);
    expect(main.sent.some(([channel]) => channel === 'web:status')).toBe(false);
  });
});
