// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false, getActiveIndex: () => 0, length: () => 1 };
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

async function open(url = 'https://router.example.lan/', { ignoreCertErrors = false } = {}): Promise<{ sessionId: string; page: FakeWebContents }> {
  const sessionId = manager.createSession(url, undefined, ignoreCertErrors);
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  return { sessionId, page: views[views.length - 1].webContents };
}

const ROUTER_CERT = 'sha256/router-self-signed';
const FORGED_CERT = 'sha256/forged';

const nextTurn = () => new Promise<void>((done) => setImmediate(done));

/** A certificate error on the page. The event has been dispatched by the time this returns. */
function raiseCertError(page: FakeWebContents, url: string, fingerprint: string) {
  const seen = { prevented: false, answer: null as boolean | null };
  // Queued before the event: reads the answer once this turn's ticks and microtasks have run, ahead of the next turn's work.
  const onceTicksRan = new Promise<boolean | null>((read) => setImmediate(() => read(seen.answer)));
  const event = { preventDefault: () => (seen.prevented = true) };
  page.emit('certificate-error', event, url, 'net::ERR_CERT_AUTHORITY_INVALID', { fingerprint, issuerName: 'x', subjectName: 'x' }, (ok: boolean) => {
    seen.answer = ok;
  });
  const inEvent = { ...seen };
  const allowed = async (): Promise<boolean> => {
    await onceTicksRan;
    await nextTurn();
    if (seen.answer === null) throw new Error('no answer');
    return seen.answer;
  };
  return { inEvent, onceTicksRan, allowed };
}

/** Whether the page went on past a certificate error. */
function certError(page: FakeWebContents, url: string, fingerprint: string): Promise<boolean> {
  return raiseCertError(page, url, fingerprint).allowed();
}

function navigating(page: FakeWebContents, event: 'will-frame-navigate' | 'will-redirect', url: string): boolean {
  let prevented = false;
  page.emit(event, { url, isMainFrame: true, preventDefault: () => (prevented = true) });
  return !prevented;
}

describe('accepting a certificate warning', () => {
  it('accepts that certificate again on the host it was shown for', async () => {
    const { sessionId, page } = await open();
    expect(await certError(page, 'https://router.example.lan/', ROUTER_CERT)).toBe(false);

    manager.acceptCert(sessionId);

    expect(await certError(page, 'https://router.example.lan/status', ROUTER_CERT)).toBe(true);
  });

  it('accepts no other certificate on that host', async () => {
    const { sessionId, page } = await open();
    await certError(page, 'https://router.example.lan/', ROUTER_CERT);
    manager.acceptCert(sessionId);

    expect(await certError(page, 'https://router.example.lan/', FORGED_CERT)).toBe(false);
  });

  it('accepts no bad certificate on any other host', async () => {
    const { sessionId, page } = await open();
    await certError(page, 'https://router.example.lan/', ROUTER_CERT);
    manager.acceptCert(sessionId);

    expect(await certError(page, 'https://bank.example.com/', FORGED_CERT)).toBe(false);
    expect(await certError(page, 'https://bank.example.com/', ROUTER_CERT)).toBe(false);
  });

  it('accepting with no warning shown accepts nothing', async () => {
    const { sessionId, page } = await open();
    manager.acceptCert(sessionId);

    expect(await certError(page, 'https://router.example.lan/', ROUTER_CERT)).toBe(false);
  });
});

/** The page's load fails, as Electron tells the manager. */
function failLoad(page: FakeWebContents, url: string, code: number, isMainFrame = true): void {
  page.emit('did-fail-load', {}, code, 'ERR_FAILED', url, isMainFrame);
}

const lostConnections = () => main.sent.filter(([channel]) => channel === 'web:status');

describe('a load that fails', () => {
  const ROUTER = 'https://router.example.lan/';
  const CERT_AUTHORITY_INVALID = -202;
  const CONNECTION_REFUSED = -102;

  async function openWithWarning() {
    const opened = await open(ROUTER);
    await certError(opened.page, ROUTER, ROUTER_CERT);
    return opened;
  }

  it('is no lost connection when it is the certificate the user is asked about', async () => {
    const { page } = await openWithWarning();

    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(lostConnections()).toEqual([]);
  });

  it('is a lost connection when the site cannot be reached, with the warning up', async () => {
    const { sessionId, page } = await openWithWarning();

    failLoad(page, ROUTER, CONNECTION_REFUSED);

    expect(lostConnections()).toEqual([['web:status', { sessionId, status: 'disconnected', error: 'ERR_FAILED' }]]);
  });

  it('is a lost connection when the bad certificate is on another host than the one shown', async () => {
    const { page } = await openWithWarning();

    failLoad(page, 'https://bank.example.com/', CERT_AUTHORITY_INVALID);

    expect(lostConnections()).toHaveLength(1);
  });

  it.each([
    { when: 'before any warning', warned: false },
    { when: 'once the user went on past the warning', warned: true },
  ])('is a lost connection $when', async ({ warned }) => {
    const { sessionId, page } = await open(ROUTER);
    if (warned) {
      await certError(page, ROUTER, ROUTER_CERT);
      manager.acceptCert(sessionId);
    }

    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(lostConnections()).toHaveLength(1);
  });

  it('is a lost connection once another page has loaded since the warning', async () => {
    const { page } = await openWithWarning();
    page.emit('did-navigate', {}, 'https://status.example.lan/');

    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(lostConnections()).toHaveLength(1);
  });

  it('leaves the warning up when the same site is loaded and refused again', async () => {
    const { page } = await openWithWarning();
    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);
    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(lostConnections()).toEqual([]);
  });

  it('keeps the session open for agents while the user is asked', async () => {
    const { sessionId, page } = await openWithWarning();

    failLoad(page, ROUTER, CERT_AUTHORITY_INVALID);

    expect(manager.listSessions().find((s) => s.id === sessionId)?.state).toBe('connected');
  });
});

describe('a page that loads after a certificate warning', () => {
  const ROUTER = 'https://router.example.lan/';
  const cleared = () => main.sent.filter(([channel]) => channel === 'web:cert-error-cleared');
  const tabOf = (sessionId: string) => manager.getTabList(sessionId).activeTabId;

  it('tells the window the warning of that tab is over', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);

    page.emit('did-navigate', {}, 'https://status.example.lan/');

    expect(cleared()).toEqual([['web:cert-error-cleared', { sessionId, tabId: tabOf(sessionId) }]]);
  });

  it('tells it nothing when no warning was up', async () => {
    const { sessionId, page } = await open(ROUTER);
    page.emit('did-navigate', {}, 'https://status.example.lan/');
    await certError(page, ROUTER, ROUTER_CERT);
    manager.acceptCert(sessionId);
    page.emit('did-navigate', {}, ROUTER);

    expect(cleared()).toEqual([]);
  });

  it('leaves no certificate behind to accept later', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);
    page.emit('did-navigate', {}, 'https://status.example.lan/');

    manager.acceptCert(sessionId);

    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);
  });
});

describe('answering a certificate error', () => {
  const ROUTER = 'https://router.example.lan/';

  it.each([
    { path: 'a first warning', ignoreCertErrors: false, earlier: 'nothing', allowed: false },
    { path: 'a repeat warning on the same tab', ignoreCertErrors: false, earlier: 'warned', allowed: false },
    { path: 'a certificate the user accepted', ignoreCertErrors: false, earlier: 'accepted', allowed: true },
    { path: 'a session that ignores certificate errors', ignoreCertErrors: true, earlier: 'nothing', allowed: true },
  ])('answers $path on a later turn, not during the event or in its ticks and microtasks', async ({ ignoreCertErrors, earlier, allowed }) => {
    const { sessionId, page } = await open(ROUTER, { ignoreCertErrors });
    if (earlier !== 'nothing') await certError(page, ROUTER, ROUTER_CERT);
    if (earlier === 'accepted') manager.acceptCert(sessionId);

    const raised = raiseCertError(page, ROUTER, ROUTER_CERT);

    expect(raised.inEvent.answer).toBeNull();
    expect(await raised.onceTicksRan).toBeNull();
    expect(await raised.allowed()).toBe(allowed);
  });

  it('stops Electron\'s own handling during the event', async () => {
    const { page } = await open();

    const raised = raiseCertError(page, ROUTER, ROUTER_CERT);

    expect(raised.inEvent.prevented).toBe(true);
    await raised.allowed();
  });

  it('shows the warning for a first certificate error and not for a repeat', async () => {
    const { sessionId, page } = await open();
    const warnings = () => main.sent.filter(([channel]) => channel === 'web:cert-error');

    const first = raiseCertError(page, ROUTER, ROUTER_CERT);
    expect(warnings()).toEqual([
      ['web:cert-error', expect.objectContaining({ sessionId, url: ROUTER })],
    ]);
    await first.allowed();
    await certError(page, ROUTER, ROUTER_CERT);

    expect(warnings()).toHaveLength(1);
  });

  it.each([
    { decision: 'denied', ignoreCertErrors: false, allowed: false },
    { decision: 'allowed', ignoreCertErrors: true, allowed: true },
  ])('still answers $decision when the tab is closed before the answer', async ({ ignoreCertErrors, allowed }) => {
    const { sessionId, page } = await open(ROUTER, { ignoreCertErrors });

    const raised = raiseCertError(page, ROUTER, ROUTER_CERT);
    manager.closeSession(sessionId);

    expect(page.isDestroyed()).toBe(true);
    expect(await raised.allowed()).toBe(allowed);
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
