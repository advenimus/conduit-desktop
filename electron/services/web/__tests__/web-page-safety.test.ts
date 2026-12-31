// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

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

const CERT_AUTHORITY_INVALID = -202;

/** The load of a page, or of a frame in it, fails. */
function failLoad(page: FakeWebContents, url: string, code: number, isMainFrame = true): void {
  page.emit('did-fail-load', {}, code, 'ERR_FAILED', url, isMainFrame);
}

/**
 * A certificate error on the page itself, or on a file in it. The event has been dispatched by the
 * time this returns. As in Electron, a page that is refused then fails to load.
 */
function raiseCertError(page: FakeWebContents, url: string, fingerprint: string, isMainFrame = true) {
  const seen = { prevented: false, answer: null as boolean | null };
  // Queued before the event: reads the answer once this turn's ticks and microtasks have run, ahead of the next turn's work.
  const onceTicksRan = new Promise<boolean | null>((read) => setImmediate(() => read(seen.answer)));
  const event = { preventDefault: () => (seen.prevented = true) };
  const answered = (ok: boolean) => {
    seen.answer = ok;
    if (!ok && isMainFrame && !page.destroyed) failLoad(page, url, CERT_AUTHORITY_INVALID);
  };
  page.emit('certificate-error', event, url, 'net::ERR_CERT_AUTHORITY_INVALID', { fingerprint, issuerName: 'x', subjectName: 'x' }, answered, isMainFrame);
  const inEvent = { ...seen };
  const allowed = async (): Promise<boolean> => {
    await onceTicksRan;
    await nextTurn();
    if (seen.answer === null) throw new Error('no answer');
    return seen.answer;
  };
  return { inEvent, onceTicksRan, allowed };
}

const activeTab = (sessionId: string) => {
  const { tabs, activeTabId } = manager.getTabList(sessionId);
  return tabs.find((tab) => tab.id === activeTabId)!;
};

const warningIn = (sessionId: string, tabId: string) => manager.getTabList(sessionId).tabs.find((tab) => tab.id === tabId)?.certWarning;

/** The user goes on past a warning: the one in the tab now, unless the click was on an earlier one. */
const accept = (sessionId: string, tabId = activeTab(sessionId).id, warningId = warningIn(sessionId, tabId)?.id) =>
  manager.acceptCert(sessionId, tabId, warningId as string);

/** Each tab list the window was sent, as the warning of every tab in it. */
const sentWarnings = () =>
  main.sent
    .filter(([channel]) => channel === 'web:tab-list-changed')
    .map(([, payload]) => (payload as ReturnType<typeof manager.getTabList>).tabs.map((tab) => tab.certWarning));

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

    accept(sessionId);

    expect(await certError(page, 'https://router.example.lan/status', ROUTER_CERT)).toBe(true);
  });

  it('accepts no other certificate on that host', async () => {
    const { sessionId, page } = await open();
    await certError(page, 'https://router.example.lan/', ROUTER_CERT);
    accept(sessionId);

    expect(await certError(page, 'https://router.example.lan/', FORGED_CERT)).toBe(false);
  });

  it('accepts no bad certificate on any other host', async () => {
    const { sessionId, page } = await open();
    await certError(page, 'https://router.example.lan/', ROUTER_CERT);
    accept(sessionId);

    expect(await certError(page, 'https://bank.example.com/', FORGED_CERT)).toBe(false);
    expect(await certError(page, 'https://bank.example.com/', ROUTER_CERT)).toBe(false);
  });

  it('accepting with no warning shown accepts nothing', async () => {
    const { sessionId, page } = await open();
    accept(sessionId);

    expect(await certError(page, 'https://router.example.lan/', ROUTER_CERT)).toBe(false);
  });
});

const lostConnections = () => main.sent.filter(([channel]) => channel === 'web:status');

describe('a load that fails', () => {
  const ROUTER = 'https://router.example.lan/';
  const CONNECTION_REFUSED = -102;

  async function openWithWarning() {
    const opened = await open(ROUTER);
    await certError(opened.page, ROUTER, ROUTER_CERT);
    return opened;
  }

  it('is no lost connection when it is the certificate the user is asked about', async () => {
    await openWithWarning();

    expect(lostConnections()).toEqual([]);
  });

  it('is a lost connection when the site cannot be reached, with the warning up', async () => {
    const { sessionId, page } = await openWithWarning();

    failLoad(page, ROUTER, CONNECTION_REFUSED);

    expect(lostConnections()).toEqual([['web:status', { sessionId, status: 'disconnected', error: 'ERR_FAILED' }]]);
  });

  it('is no lost connection when it is a frame in the page', async () => {
    const { page } = await open(ROUTER);

    failLoad(page, 'https://ads.example.net/', CONNECTION_REFUSED, false);

    expect(lostConnections()).toEqual([]);
  });

  it.each([
    { what: 'another host', url: 'https://bank.example.com/', fingerprint: FORGED_CERT },
    { what: 'another port', url: 'https://router.example.lan:8443/', fingerprint: ROUTER_CERT },
    { what: 'the same host with another certificate', url: ROUTER, fingerprint: FORGED_CERT },
  ])('asks about the certificate of $what instead of the one shown', async ({ url, fingerprint }) => {
    const { sessionId, page } = await openWithWarning();
    const first = sentWarnings().length;

    expect(await certError(page, url, fingerprint)).toBe(false);

    expect(lostConnections()).toEqual([]);
    expect(sentWarnings().slice(first)).toEqual([[expect.objectContaining({ url })]]);
    accept(sessionId);
    expect(await certError(page, url, fingerprint)).toBe(true);
    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);
  });

  it('is a lost connection when it is a certificate the user is not asked about', async () => {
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
      accept(sessionId);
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

    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);

    expect(lostConnections()).toEqual([]);
  });

  it('keeps the session open for agents while the user is asked', async () => {
    const { sessionId } = await openWithWarning();

    expect(manager.listSessions().find((s) => s.id === sessionId)?.state).toBe('connected');
  });
});

describe('the certificate warning of a tab', () => {
  const ROUTER = 'https://router.example.lan/';
  const STATUS = 'https://status.example.lan/';
  const SHOWN = { id: expect.any(String), url: ROUTER, error: 'net::ERR_CERT_AUTHORITY_INVALID', issuer: 'x', subject: 'x' };

  it('goes to the window with the tab list, without the fingerprint', async () => {
    const { page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);

    expect(sentWarnings()).toEqual([[SHOWN]]);
    expect(JSON.stringify(main.sent)).not.toContain(ROUTER_CERT);
  });

  it('keeps its id while the same certificate is refused again, and another one has its own', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);
    const shown = activeTab(sessionId).certWarning?.id;

    await certError(page, ROUTER, ROUTER_CERT);
    expect(activeTab(sessionId).certWarning?.id).toBe(shown);

    await certError(page, ROUTER, FORGED_CERT);
    expect(activeTab(sessionId).certWarning?.id).not.toBe(shown);
  });

  it('is not accepted by a click on the warning it took the place of', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);
    const clicked = activeTab(sessionId).certWarning?.id;
    await certError(page, STATUS, FORGED_CERT);
    const loads = vi.spyOn(page, 'loadURL');

    accept(sessionId, activeTab(sessionId).id, clicked);

    expect(loads).not.toHaveBeenCalled();
    expect(activeTab(sessionId).certWarning).toMatchObject({ url: STATUS });
    expect(await certError(page, STATUS, FORGED_CERT)).toBe(false);
    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);
  });

  it('is over once the tab has loaded another page', async () => {
    const { page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);

    page.emit('did-navigate', {}, STATUS);

    expect(sentWarnings()).toEqual([[SHOWN], [null]]);
  });

  it('sends no tab list for a page that loads with no warning up', async () => {
    const { page } = await open(ROUTER);

    page.emit('did-navigate', {}, STATUS);

    expect(sentWarnings()).toEqual([]);
  });

  it('leaves no certificate behind to accept later', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);
    page.emit('did-navigate', {}, STATUS);

    accept(sessionId);

    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(false);
  });

  it('is over as soon as the user goes on', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);

    accept(sessionId);

    expect(sentWarnings()).toEqual([[SHOWN], [null]]);
  });

  it('is accepted for the tab the user saw it in, not the one the session has since moved to', async () => {
    const { sessionId, page } = await open(ROUTER);
    const seen = activeTab(sessionId).id;
    await certError(page, ROUTER, ROUTER_CERT);
    manager.createTab(sessionId, STATUS);
    const other = views[views.length - 1].webContents;
    await certError(other, STATUS, FORGED_CERT);

    accept(sessionId, seen);

    expect(activeTab(sessionId).certWarning).toMatchObject({ url: STATUS });
    expect(await certError(page, ROUTER, ROUTER_CERT)).toBe(true);
    expect(await certError(other, STATUS, FORGED_CERT)).toBe(false);
  });

  it('leaves the automatic login for the page that loads once the user goes on', async () => {
    const logins: string[] = [];
    manager.onPageLoaded = (_sessionId, entryId) => void logins.push(entryId);
    const sessionId = manager.createSession(ROUTER, undefined, false, 'entry-1');
    await manager.createWebview(sessionId, 0, 0, 800, 600);
    const page = views[views.length - 1].webContents;
    await certError(page, ROUTER, ROUTER_CERT);
    page.emit('did-finish-load');
    expect(logins).toEqual([]);

    accept(sessionId);
    page.emit('did-navigate', {}, ROUTER);
    page.emit('did-finish-load');

    expect(logins).toEqual(['entry-1']);
  });

  it('is nothing to accept once it is over or its tab is closed', async () => {
    const { sessionId, page } = await open(ROUTER);
    const seen = activeTab(sessionId).id;
    const loads = vi.spyOn(page, 'loadURL');

    accept(sessionId, seen);
    manager.createTab(sessionId, STATUS);
    manager.closeTab(sessionId, seen);
    accept(sessionId, seen);

    expect(loads).not.toHaveBeenCalled();
  });

  describe('keeps its page off the screen', () => {
    const onScreen = () => main.children.map((view) => view.webContents);

    async function openWithWarning() {
      const opened = await open(ROUTER);
      expect(onScreen()).toEqual([opened.page]);
      await certError(opened.page, ROUTER, ROUTER_CERT);
      return opened;
    }

    it('from the moment it is up, and for a show already on its way', async () => {
      const { sessionId } = await openWithWarning();
      expect(onScreen()).toEqual([]);

      manager.showSession(sessionId);

      expect(onScreen()).toEqual([]);
    });

    it('when the window draws the tab anew, as in another pane', async () => {
      const { sessionId } = await openWithWarning();

      await manager.createWebview(sessionId, 400, 0, 400, 600);

      expect(onScreen()).toEqual([]);
    });

    it('when the user goes to a tab without one and back, or closes that one', async () => {
      const { sessionId } = await openWithWarning();
      const warned = activeTab(sessionId).id;
      manager.createTab(sessionId, STATUS);
      const fine = activeTab(sessionId).id;
      manager.showSession(sessionId);
      expect(onScreen()).toEqual([views[1].webContents]);

      manager.switchTab(sessionId, warned);
      expect(onScreen()).toEqual([]);

      manager.switchTab(sessionId, fine);
      manager.showSession(sessionId);
      manager.closeTab(sessionId, fine);
      expect(onScreen()).toEqual([]);
    });

    it('when the window comes back from the tray', async () => {
      const { sessionId, page } = await open(ROUTER);
      main.isVisible = () => false;
      manager.showSession(sessionId);
      await certError(page, ROUTER, ROUTER_CERT);

      main.isVisible = () => true;
      manager.showParkedViews(main as never);

      expect(onScreen()).toEqual([]);
    });

    it('until the user goes on', async () => {
      const { sessionId, page } = await openWithWarning();
      accept(sessionId);

      manager.showSession(sessionId);

      expect(onScreen()).toEqual([page]);
    });
  });
});

/** A file in the page (an image, a frame, a request) comes with a bad certificate. */
const fileCertError = (page: FakeWebContents, url: string, fingerprint: string) => raiseCertError(page, url, fingerprint, false).allowed();

describe('a bad certificate on a file in a page', () => {
  const ROUTER = 'https://router.example.lan/';
  const CDN = 'https://cdn.example.net/logo.png';

  it('is refused with no warning, and the page stays on screen', async () => {
    const { page } = await open(ROUTER);

    expect(await fileCertError(page, CDN, FORGED_CERT)).toBe(false);

    expect(sentWarnings()).toEqual([]);
    expect(main.children.map((view) => view.webContents)).toEqual([page]);
  });

  it('leaves a warning already up as it is', async () => {
    const { sessionId, page } = await open(ROUTER);
    await certError(page, ROUTER, ROUTER_CERT);
    const shown = activeTab(sessionId).certWarning;

    expect(await fileCertError(page, CDN, FORGED_CERT)).toBe(false);

    expect(activeTab(sessionId).certWarning).toEqual(shown);
    expect(sentWarnings()).toHaveLength(1);
  });

  it('is let through where the user accepted that certificate, or the session ignores certificate errors', async () => {
    const accepting = await open(ROUTER);
    await certError(accepting.page, ROUTER, ROUTER_CERT);
    accept(accepting.sessionId);
    const ignoring = await open(ROUTER, { ignoreCertErrors: true });

    expect(await fileCertError(accepting.page, `${ROUTER}logo.png`, ROUTER_CERT)).toBe(true);
    expect(await fileCertError(ignoring.page, CDN, FORGED_CERT)).toBe(true);
  });

  it('is logged once for each page loaded, however many files are refused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warn.mockRestore());
    const { page } = await open(ROUTER);

    await fileCertError(page, CDN, FORGED_CERT);
    await fileCertError(page, CDN, FORGED_CERT);
    await fileCertError(page, 'https://ads.example.net/ad?user=7', ROUTER_CERT);
    expect(warn.mock.calls).toEqual([[expect.stringContaining('https://cdn.example.net')]]);

    page.emit('did-navigate', {}, 'https://status.example.lan/');
    await fileCertError(page, CDN, FORGED_CERT);
    expect(warn).toHaveBeenCalledTimes(2);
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
    if (earlier === 'accepted') accept(sessionId);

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
    const first = raiseCertError(page, ROUTER, ROUTER_CERT);
    expect(sentWarnings()).toEqual([[expect.objectContaining({ url: ROUTER })]]);
    await first.allowed();
    await certError(page, ROUTER, ROUTER_CERT);

    expect(sentWarnings()).toHaveLength(1);
    expect(activeTab(sessionId).certWarning).toMatchObject({ url: ROUTER });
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
