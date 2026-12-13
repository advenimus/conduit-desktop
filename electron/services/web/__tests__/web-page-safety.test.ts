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

beforeEach(() => {
  views.length = 0;
  main = new FakeWindow();
  const host = new FakeWindow();
  manager = new WebSessionManager(() => main as never, { window: () => host as never });
});

async function open(url = 'https://router.example.lan/'): Promise<{ sessionId: string; page: FakeWebContents }> {
  const sessionId = manager.createSession(url);
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  return { sessionId, page: views[views.length - 1].webContents };
}

const ROUTER_CERT = 'sha256/router-self-signed';
const FORGED_CERT = 'sha256/forged';

/** A certificate error on the page; resolves with whether the page went on. */
function certError(page: FakeWebContents, url: string, fingerprint: string): boolean {
  let allowed: boolean | null = null;
  const event = { preventDefault: () => undefined };
  page.emit('certificate-error', event, url, 'net::ERR_CERT_AUTHORITY_INVALID', { fingerprint, issuerName: 'x', subjectName: 'x' }, (ok: boolean) => {
    allowed = ok;
  });
  if (allowed === null) throw new Error('no answer');
  return allowed;
}

function navigating(page: FakeWebContents, event: 'will-frame-navigate' | 'will-redirect', url: string): boolean {
  let prevented = false;
  page.emit(event, { url, isMainFrame: true, preventDefault: () => (prevented = true) });
  return !prevented;
}

describe('accepting a certificate warning', () => {
  it('accepts that certificate again on the host it was shown for', async () => {
    const { sessionId, page } = await open();
    expect(certError(page, 'https://router.example.lan/', ROUTER_CERT)).toBe(false);

    manager.acceptCert(sessionId);

    expect(certError(page, 'https://router.example.lan/status', ROUTER_CERT)).toBe(true);
  });

  it('accepts no other certificate on that host', async () => {
    const { sessionId, page } = await open();
    certError(page, 'https://router.example.lan/', ROUTER_CERT);
    manager.acceptCert(sessionId);

    expect(certError(page, 'https://router.example.lan/', FORGED_CERT)).toBe(false);
  });

  it('accepts no bad certificate on any other host', async () => {
    const { sessionId, page } = await open();
    certError(page, 'https://router.example.lan/', ROUTER_CERT);
    manager.acceptCert(sessionId);

    expect(certError(page, 'https://bank.example.com/', FORGED_CERT)).toBe(false);
    expect(certError(page, 'https://bank.example.com/', ROUTER_CERT)).toBe(false);
  });

  it('accepting with no warning shown accepts nothing', async () => {
    const { sessionId, page } = await open();
    manager.acceptCert(sessionId);

    expect(certError(page, 'https://router.example.lan/', ROUTER_CERT)).toBe(false);
  });
});

describe('where a web session may go', () => {
  it('pages and frames may navigate on the web', async () => {
    const { page } = await open();
    expect(navigating(page, 'will-frame-navigate', 'https://other.example.com/')).toBe(true);
    expect(navigating(page, 'will-frame-navigate', 'about:blank')).toBe(true);
    expect(navigating(page, 'will-redirect', 'https://login.example.com/')).toBe(true);
  });

  it('pages and frames may not navigate to local files, the app or other apps', async () => {
    const { page } = await open();
    for (const url of ['file:///etc/passwd', 'conduit://auth/callback#user_id=u&session=s', 'search-ms:query=x', 'ms-msdt:/id']) {
      expect(navigating(page, 'will-frame-navigate', url)).toBe(false);
      expect(navigating(page, 'will-redirect', url)).toBe(false);
    }
  });

  it('a session, tab or navigation opens only http and https addresses', async () => {
    expect(() => manager.createSession('file:///etc/passwd')).toThrow(/only http and https/);
    expect(() => manager.createSession('conduit://auth/callback')).toThrow(/only http and https/);
    const { sessionId } = await open();
    expect(() => manager.createTab(sessionId, 'file:///etc/passwd')).toThrow(/only http and https/);
    await expect(manager.navigate(sessionId, 'conduit://x')).rejects.toThrow(/only http and https/);
    expect(manager.createTab(sessionId, 'about:blank')).toBeTruthy();
  });
});
