// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The slice of jsdom these tests use (it ships no types). */
interface JSDOM {
  readonly window: Window & { eval(code: string): unknown };
  reconfigure(settings: { url: string }): void;
}
const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { runScripts: 'outside-only'; url: string }) => JSDOM;
};

const SECRET = 's3cret pass';
const LOGIN_FORM = '<form id="login"><input id="user" type="text"><input id="pw" type="password"><button id="go">Sign in</button></form>';

/**
 * A document as the renderer holds it; `type` is how the browser loaded it (0 new, 1 reload, 2 history),
 * `byWorker` whether a service worker handled its load.
 */
function documentAt(url: string, html: string, type: number, byWorker = false): JSDOM {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only', url });
  Object.defineProperty(dom.window.performance, 'navigation', { value: { type } });
  Object.defineProperty(dom.window.performance, 'getEntriesByType', { value: () => [{ workerStart: byWorker ? 12 : 0 }] });
  Object.defineProperty(dom.window.navigator, 'serviceWorker', { value: { controller: byWorker ? {} : null } });
  return dom;
}

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  url = '';
  dom = documentAt('about:blank', '', 0);
  private entries: string[] = [];
  private index = -1;
  readonly navigationHistory = {
    canGoBack: () => this.index > 0,
    canGoForward: () => this.index < this.entries.length - 1,
    getActiveIndex: () => this.index,
    length: () => this.entries.length,
  };
  isDestroyed = () => false;
  close = () => {
    this.emit('destroyed');
  };
  setUserAgent = () => undefined;
  setBackgroundThrottling = () => undefined;
  setWindowOpenHandler = () => undefined;
  getURL = () => this.url;
  getTitle = () => '';
  /** The page's security origin when its address does not show it (a blob: or about:blank page a page made). */
  originOf: string | null = null;
  get mainFrame() {
    const fromUrl = /^https?:/.test(this.url) ? new URL(this.url).origin : 'null';
    return { origin: this.originOf ?? fromUrl };
  }
  loadURL = async (url: string) => {
    this.url = url;
  };

  /** Scripts sent to the page but Conduit's looks at it, in order: [world, code], world 0 for the page's own. */
  sent: [number, string][] = [];
  /** How many times Conduit looked at the page (whether a mark may end, how it was loaded). */
  checks = 0;
  /** False for a page that answers no script (blocked in a dialog). */
  answers = true;
  /** A service worker handles the next document's load. */
  nextByWorker = false;
  /** The main frame is loading: a document, or a navigation to the next one. */
  loading = false;
  isLoadingMainFrame = () => this.loading;
  /** As Electron does: a script sent while the main frame loads runs once it stops, in the document shown then. */
  private async whenLoaded(): Promise<void> {
    if (this.url !== '' && !this.loading) return;
    await new Promise((resolve) => this.once('did-stop-loading', resolve));
  }
  /** Called after each script of the page's own world runs. */
  onScript: (() => void) | null = null;
  executeJavaScript = async (code: string) => {
    await this.whenLoaded();
    this.sent.push([0, code]);
    const result = this.dom.window.eval(code);
    this.onScript?.();
    return result;
  };
  executeJavaScriptInIsolatedWorld = async (world: number, scripts: { code: string }[]) => {
    await this.whenLoaded();
    if (!this.answers) return new Promise(() => undefined);
    let result: unknown;
    for (const { code } of scripts) {
      if (code.startsWith(END_CHECK_START) || code === LOAD_TYPE_SCRIPT) this.checks += 1;
      else this.sent.push([world, code]);
      result = this.dom.window.eval(code);
    }
    return result;
  };

  /** Runs `code` as the page's own script. */
  inPage(code: string): unknown {
    return this.dom.window.eval(code);
  }

  /** A link or an address starts loading a new document; it is shown once `finish` is called. */
  begin(url: string, html = LOGIN_FORM): () => void {
    this.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false });
    this.loading = true;
    return () => {
      this.entries = [...this.entries.slice(0, this.index + 1), url];
      this.index += 1;
      this.show(url, html, 0);
    };
  }

  /** A link or an address, or the one it redirects to (`url`), is refused for its certificate: no 'did-navigate' comes. */
  refuse(url: string, asked = url): void {
    this.emit('did-start-navigation', { url: asked, isMainFrame: true, isSameDocument: false });
    this.url = url;
    this.emit('certificate-error', { preventDefault: () => undefined }, url, 'net::ERR_CERT_AUTHORITY_INVALID', { fingerprint: 'sha256/bad', issuerName: 'x', subjectName: 'x' }, () => undefined, true);
    this.emit('did-fail-load', {}, -202, 'net::ERR_CERT_AUTHORITY_INVALID', url, true);
    this.emit('did-stop-loading');
  }

  /** The page shown is still loading (its images, say); no new document comes. */
  stillLoading(): () => void {
    this.loading = true;
    return () => {
      this.loading = false;
      this.emit('did-stop-loading');
    };
  }

  /** A link or an address loads a new document: a new history entry after this one. */
  load(url: string, html = LOGIN_FORM): void {
    this.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false });
    this.entries = [...this.entries.slice(0, this.index + 1), url];
    this.index += 1;
    this.show(url, html, 0);
  }

  /** The tab goes back one entry; `html` is the document as the browser builds it again, fields put back. */
  back(html: string): void {
    const url = this.entries[this.index - 1];
    this.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false });
    this.index -= 1;
    this.show(url, html, 2);
  }

  /** The page replaces itself with another address (`location.replace`), in the same history entry. */
  replace(url: string, html = ''): void {
    this.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument: false });
    this.entries[this.index] = url;
    this.show(url, html, 0);
  }

  reloadPage(html = LOGIN_FORM): void {
    this.emit('did-start-navigation', { url: this.url, isMainFrame: true, isSameDocument: false });
    this.show(this.url, html, 1);
  }

  private show(url: string, html: string, type: number): void {
    this.url = url;
    this.originOf = null;
    this.dom = documentAt(url, html, type, this.nextByWorker);
    this.nextByWorker = false;
    this.emit('did-navigate', {}, url);
    this.loading = false;
    this.emit('did-stop-loading');
  }
}

const views: { webContents: FakeWebContents }[] = [];
const clip = vi.hoisted(() => ({ text: '' }));

vi.mock('electron', () => {
  class WebContentsView {
    readonly webContents = new FakeWebContents();
    constructor() {
      views.push(this);
    }
    setBounds() {}
  }
  return {
    app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app', isPackaged: false },
    session: { defaultSession: { on: () => undefined } },
    shell: {},
    clipboard: { readText: async () => clip.text, clear: () => void (clip.text = '') },
    BrowserWindow: class {},
    WebContentsView,
  };
});
vi.mock('sharp', () => ({ default: () => ({}) }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { WebSessionManager } = await import('../manager.js');
const { ScriptResidue } = await import('../script-residue.js');
const { COPY_GUARD_WORLD, copyGuardScript } = await import('../copy-guard.js');
const { endCheckScript, LOAD_TYPE_SCRIPT, PAGE_LOOK_MS } = await import('../page-secret.js');
const { PAGE_CHANGED } = await import('../page-document.js');
const { WebView2Session } = await import('../webview2-session.js');
// The agent helper's own wait for an answer, which a navigation must end within.
const { REQUEST_TIMEOUT_MS } = (await import(path.join(import.meta.dirname, '..', '..', '..', '..', 'mcp', 'src', 'ipc-client.ts'))) as { REQUEST_TIMEOUT_MS: number };
const END_CHECK_START = endCheckScript([], []).slice(0, 40);

function mainWindow() {
  return {
    contentView: { addChildView: () => undefined, removeChildView: () => undefined },
    isDestroyed: () => false,
    isVisible: () => true,
    webContents: { send: () => undefined, getZoomFactor: () => 1 },
  };
}

const residueDirs: string[] = [];

/** The record of sites agent scripts ran on, in a folder of the test's own; `cleared` lists the sites cleaned. */
function testResidue(clear: (origin: string) => Promise<void> = async () => undefined) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-residue-'));
  residueDirs.push(dir);
  const cleared: string[] = [];
  const file = path.join(dir, 'sites.json');
  // A profile whose record is in place and empty: no site waits to be cleaned.
  fs.writeFileSync(file, '[]');
  const residue = new ScriptResidue({ file: () => file, clear: async (origin) => {
    await clear(origin);
    cleared.push(origin);
  }, clearAll: async () => void cleared.push('*') });
  return { residue, cleared, file };
}

async function openPage(residue = testResidue().residue) {
  const win = mainWindow();
  const manager = new WebSessionManager(() => win as never, { window: () => mainWindow() as never }, undefined, residue);
  const sessionId = manager.createSession('https://portal.example.com/login');
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  const page = views[views.length - 1].webContents;
  page.load('https://portal.example.com/login');
  return { manager, sessionId, page };
}

beforeEach(() => {
  views.length = 0;
  clip.text = '';
});

afterEach(() => {
  vi.useRealTimers();
  for (const dir of residueDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Lets the checks and sends a step started settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const holds = (manager: InstanceType<typeof WebSessionManager>, sessionId: string) => manager.agentPage(sessionId)!.secretTyped;

describe('what agents did to the page in a tab', () => {
  it('starts with nothing, and keeps a script run and a typed secret until the tab loads another page', async () => {
    const { manager, sessionId, page } = await openPage();
    const first = manager.agentPage(sessionId)!;
    expect(first).toMatchObject({ scripted: false, secretTyped: false });

    manager.markAgentPage(sessionId, 'scripted');
    manager.markAgentPage(sessionId, 'secret');
    expect(manager.agentPage(sessionId)).toEqual({ key: first.key, checkable: true, scripted: true, secretTyped: true, secretGiven: false, secretInAddress: false, anyPageHoldsSecret: true });

    page.emit('did-navigate-in-page', {}, 'https://portal.example.com/login#step2');
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true, secretTyped: true });

    page.load('https://elsewhere.example.net/home');
    const next = manager.agentPage(sessionId)!;
    expect(next).toMatchObject({ scripted: false, secretTyped: false });
    expect(next.key).not.toBe(first.key);
  });

  it('carries the values typed into a page for one page only, so an address that holds one shows', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET]);
    page.load('https://portal.example.com/login?pw=s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretInAddress: true });
    page.load('https://portal.example.com/home?pw=s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });
  });

  it.each([
    { address: 'holds the typed secret', url: 'https://portal.example.com:8443/login?pw=s3cret+pass', shows: true },
    { address: 'does not hold it', url: 'https://portal.example.com:8443/login?user=jo', shows: false },
  ])('shows a secret in the address of a page refused for its certificate only when the address $address', async ({ url, shows }) => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET]);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });

    page.refuse(url);

    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: shows });
  });

  it('shows a secret that a redirect put in the refused address', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET]);

    page.refuse('https://portal.example.com:8443/login?pw=s3cret+pass', 'https://portal.example.com/signin');

    expect(manager.getUrl(sessionId)).toContain('s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: true });
  });

  it('still shows it once the page took its login form away and holds the secret no more', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    page.inPage("document.getElementById('login').remove()");
    page.refuse('https://portal.example.com:8443/login?pw=s3cret+pass');

    await manager.beforeAgentRequest(sessionId);

    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretInAddress: true });
    page.load('https://portal.example.com/home');
    page.load('https://portal.example.com/home?pw=s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });
  });

  it('still shows it when the user goes on to the refused address after the page let the secret go', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    page.inPage("document.getElementById('login').remove()");
    const refused = 'https://portal.example.com:8443/login?pw=s3cret+pass';
    page.refuse(refused);
    await manager.beforeAgentRequest(sessionId);

    page.load(refused);

    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretInAddress: true, anyPageHoldsSecret: false });
  });

  it("on a page an agent reached, starts the page's copy guard with the typed values when a secret is typed, before the secret is sent", async () => {
    const { manager, sessionId, page } = await openPage();
    await manager.beforeAgentRequest(sessionId);
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    expect(page.sent.map(([world]) => world)).toEqual([COPY_GUARD_WORLD, COPY_GUARD_WORLD]);
    expect(page.sent[0][1]).toBe(copyGuardScript([SECRET]));
    manager.markAgentPage(sessionId, 'scripted');
    expect(page.sent).toHaveLength(2);
  });

  it('limits a page only the user uses in nothing: no copy guard, and the page may write to the clipboard', async () => {
    const { manager, sessionId, page } = await openPage();
    const contents = page as unknown as { id: number };
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    expect(page.sent).toEqual([]);
    expect(manager.pageHoldsSecret(contents)).toBe(false);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it("starts the limits when an agent's request reaches the page, before the request runs", async () => {
    const { manager, sessionId, page } = await openPage();
    const contents = page as unknown as { id: number };
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.beforeAgentRequest(sessionId);
    expect(page.sent).toEqual([[COPY_GUARD_WORLD, copyGuardScript([SECRET])]]);
    expect(manager.pageHoldsSecret(contents)).toBe(true);
    expect(manager.pageHoldsSecret({ id: -1 })).toBe(false);
    expect(manager.pageHoldsSecret(null)).toBe(false);
    page.load('https://portal.example.com/home');
    expect(manager.pageHoldsSecret(contents)).toBe(false);
  });

  it('says a page holds a secret while any tab of any web session does, and through the page after the filled one', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET]);
    const filledTab = manager.getTabList(sessionId).activeTabId;
    const otherTab = manager.createTab(sessionId, 'https://elsewhere.example.net/');
    manager.switchTab(sessionId, otherTab);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, anyPageHoldsSecret: true });
    const otherSession = manager.createSession('https://other.example.org/');
    await manager.createWebview(otherSession, 0, 0, 800, 600);
    expect(manager.agentPage(otherSession)).toMatchObject({ secretTyped: false, anyPageHoldsSecret: true });

    manager.switchTab(sessionId, filledTab!);
    page.load('https://portal.example.com/home');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, anyPageHoldsSecret: true });
    page.load('https://portal.example.com/later');
    expect(manager.agentPage(sessionId)).toMatchObject({ anyPageHoldsSecret: false });
    expect(manager.agentPage(otherSession)).toMatchObject({ anyPageHoldsSecret: false });
  });

  it("takes the tab's address from its own in-page routes, not a frame's", async () => {
    const { manager, sessionId, page } = await openPage();
    page.emit('did-navigate-in-page', {}, 'https://ads.example.org/frame#2', false);
    expect(manager.getTabList(sessionId).tabs[0].url).toBe('https://portal.example.com/login');
    page.emit('did-navigate-in-page', {}, 'https://portal.example.com/login#step2', true);
    expect(manager.getTabList(sessionId).tabs[0].url).toBe('https://portal.example.com/login#step2');
  });

  it('carries nothing from a page no secret was typed into', async () => {
    const { manager, sessionId, page } = await openPage();
    page.load('https://portal.example.com/login?pw=anything');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });
  });
});

describe('filling a field', () => {
  const valueOf = (page: FakeWebContents, selector: string) => page.inPage(`document.querySelector('${selector}').value`);

  it('fills only a password field when told to, checked by the script that fills it', async () => {
    const { manager, sessionId, page } = await openPage();
    expect(await manager.fillInput(sessionId, '#user', 'not-for-a-text-field', true)).toBe('not_password');
    expect(valueOf(page, '#user')).toBe('');
    expect(await manager.fillInput(sessionId, '#pw', 'for-the-password-field', true)).toBe(true);
    expect(valueOf(page, '#pw')).toBe('for-the-password-field');
  });

  it('fills any field otherwise, and says when there is none', async () => {
    const { manager, sessionId, page } = await openPage();
    expect(await manager.fillInput(sessionId, '#user', 'admin')).toBe(true);
    expect(valueOf(page, '#user')).toBe('admin');
    expect(await manager.fillInput(sessionId, '#missing', 'admin', true)).toBe(false);
  });
});

describe('a single-page app the login was filled into', () => {
  /** The password filled into the login form by the fill the secret typing rule allows unasked. */
  async function filledLogin() {
    const opened = await openPage();
    opened.manager.markAgentPage(opened.sessionId, 'secret', [SECRET], 'fill');
    await opened.manager.fillInput(opened.sessionId, '#pw', SECRET, true);
    return opened;
  }

  /** The app signs in: the login form leaves the page, the address stays. */
  const signIn = (page: FakeWebContents) => page.inPage(`document.querySelector('#login').remove(); document.body.append('Welcome')`);

  it('stops holding the secret once it signed in with no new page and the value is gone, but stays given it until a new page', async () => {
    const { manager, sessionId, page } = await filledLogin();
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretGiven: true, anyPageHoldsSecret: false });
    expect(manager.pageHoldsSecret(page as unknown as { id: number })).toBe(false);
    page.load('https://portal.example.com/home', '<p>home</p>');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretGiven: false });
  });

  it('checks again when the app changes its route', async () => {
    const { manager, sessionId, page } = await filledLogin();
    signIn(page);
    page.emit('did-navigate-in-page', {}, 'https://portal.example.com/#/dashboard');
    await settled();
    expect(holds(manager, sessionId)).toBe(false);
  });

  it('keeps holding it while the field is still in the page, even emptied', async () => {
    const { manager, sessionId, page } = await filledLogin();
    await manager.beforeAgentRequest(sessionId);
    expect(page.checks).toBe(1);
    expect(holds(manager, sessionId)).toBe(true);
    expect(manager.pageHoldsSecret(page as unknown as { id: number })).toBe(true);
    page.inPage(`document.querySelector('#pw').value = ''`);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps holding it while the page shows the value anywhere: a new field the app drew, the text, the address', async () => {
    const { manager, sessionId, page } = await filledLogin();
    signIn(page);
    page.inPage(`var again = document.createElement('input'); again.type = 'password'; again.value = ${JSON.stringify(SECRET)}; document.body.append(again)`);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
    page.inPage(`document.body.innerHTML = ''`);
    page.dom.reconfigure({ url: 'https://portal.example.com/#/welcome?pw=s3cret%20pass' });
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps holding it until a new page once agent input that could change text reached the page (fill, Home, a character, then the form goes)', async () => {
    const { manager, sessionId, page } = await filledLogin();
    manager.agentEditsText(sessionId, false)();
    page.inPage(`document.querySelector('#pw').value = 'sZ3cret pass'`);
    signIn(page);
    page.inPage(`var edited = document.createElement('input'); edited.value = 'sZ3cret pass'; document.body.append(edited)`);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
    page.load('https://portal.example.com/home');
    expect(holds(manager, sessionId)).toBe(false);
  });

  it('keeps holding it once a look found the filled field changed, though no agent input was seen and the field later goes', async () => {
    const { manager, sessionId, page } = await filledLogin();
    page.inPage(`document.querySelector('#pw').value = 's3cret passZ'`);
    await manager.beforeAgentRequest(sessionId);
    page.inPage(`document.querySelector('#pw').value = ''`);
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps holding a value marked while agent input that could change text was still on its way', async () => {
    const { manager, sessionId, page } = await openPage();
    const typing = manager.agentEditsText(sessionId, true);
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    typing();
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps holding it while the fill is on its way, whatever the page holds', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(page.checks).toBe(0);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps holding a value typed as keys until the tab loads another page', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'keys');
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
    page.load('https://portal.example.com/home');
    expect(holds(manager, sessionId)).toBe(false);
  });

  it('keeps a value filled into a field that is not a password field, which the page may show elsewhere unseen', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#user', SECRET);
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('keeps a value the user allowed into a password field, since that fill is not the one the rule allows unasked (the page may have run an agent script)', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET);
    signIn(page);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('lets a fill that typed nothing end with the rest, and counts the page given nothing', async () => {
    const { manager, sessionId } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretGiven: true });
    expect(await manager.fillInput(sessionId, '#user', SECRET, true)).toBe('not_password');
    await manager.beforeAgentRequest(sessionId);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretGiven: false });
  });
});

describe('a page that does not answer', () => {
  it('holds an agent request up no longer than one look, and keeps its mark', async () => {
    vi.useFakeTimers();
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    page.inPage(`document.querySelector('#login').remove()`);
    page.answers = false;
    let done = false;
    const before = manager.beforeAgentRequest(sessionId).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(PAGE_LOOK_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2 * PAGE_LOOK_MS);
    await before;
    expect(holds(manager, sessionId)).toBe(true);
  });

  it("holds up no request for another session's page", async () => {
    const { manager, sessionId: stuck, page: stuckPage } = await openPage();
    manager.markAgentPage(stuck, 'secret', [SECRET], 'keys');
    stuckPage.answers = false;
    const other = manager.createSession('https://other.example.org/');
    await manager.createWebview(other, 0, 0, 800, 600);
    views[views.length - 1].webContents.load('https://other.example.org/');
    await manager.beforeAgentRequest(other);
    await manager.beforeAgentRequest(null);
    expect(stuckPage.checks).toBe(0);
  });
});

describe('a page the tab goes back to', () => {
  const putBack = (value: string) => `<form id="login"><input id="user" type="text" value="${value}"><input id="pw" type="password"></form>`;

  it('holds what was typed into a text field of it before, from before the browser shows it until a new page loads', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#user', SECRET);
    page.load('https://portal.example.com/next', '<p>next</p>');
    expect(holds(manager, sessionId)).toBe(false);

    const seen: boolean[] = [];
    page.once('did-start-navigation', () => seen.push(holds(manager, sessionId)));
    page.back(putBack(SECRET));
    expect(seen).toEqual([true]);
    expect(holds(manager, sessionId)).toBe(true);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);

    page.load('https://portal.example.com/later', '<p>later</p>');
    await settled();
    expect(holds(manager, sessionId)).toBe(false);
  });

  it('holds an edited value too, which no look could find again', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'keys');
    page.load('https://portal.example.com/next', '<p>next</p>');
    page.back(putBack('sZ3cret pass'));
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('holds it on a reload of the page', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'keys');
    page.reloadPage(putBack(SECRET));
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(true);
  });

  it('drops it once the browser says a page that replaced itself loaded as a new page', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'keys');
    page.replace('https://portal.example.com/dashboard', '<p>dashboard</p>');
    expect(holds(manager, sessionId)).toBe(true);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(false);
  });

  it('holds nothing from a page whose secret went only into a password field, which the browser never puts back, and looks at no new page', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    page.load('https://portal.example.com/home', '<p>home</p>');
    const looks = page.checks;
    expect(holds(manager, sessionId)).toBe(false);
    page.back(LOGIN_FORM);
    await manager.beforeAgentRequest(sessionId);
    expect(holds(manager, sessionId)).toBe(false);
    expect(page.checks).toBe(looks);
  });
});

describe('the clipboard while an agent works', () => {
  it('drops a value typed into a page an agent reached before any agent request runs, wherever it acts', async () => {
    const { manager, sessionId } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    clip.text = `pw: ${SECRET}`;
    await manager.beforeAgentRequest(null);
    expect(clip.text).toBe(`pw: ${SECRET}`);

    await manager.beforeAgentRequest(sessionId);
    expect(clip.text).toBe('');
    clip.text = SECRET;
    await manager.beforeAgentRequest('an-rdp-session');
    expect(clip.text).toBe('');
  });

  it('leaves anything else on the clipboard alone', async () => {
    const { manager, sessionId } = await openPage();
    manager.markAgentPage(sessionId, 'secret', [SECRET], 'fill');
    clip.text = 'order 1234';
    await manager.beforeAgentRequest(sessionId);
    expect(clip.text).toBe('order 1234');
  });
});

describe("what an agent's page script may leave in a site", () => {
  const SITE = 'https://portal.example.com';
  const onFile = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : []);

  it('puts the site on file before the script runs, and counts every open page of the site as one an agent ran a script in', async () => {
    const { residue, file } = testResidue();
    const { manager, sessionId } = await openPage(residue);
    const other = manager.createTab(sessionId, `${SITE}/settings`);
    views[views.length - 1].webContents.load(`${SITE}/settings`);
    const elsewhere = manager.createTab(sessionId, 'https://elsewhere.example.net/');
    views[views.length - 1].webContents.load('https://elsewhere.example.net/');
    const first = manager.getTabList(sessionId).tabs[0].id;
    manager.switchTab(sessionId, first);

    manager.markAgentPage(sessionId, 'scripted');
    expect(onFile(file)).toEqual([SITE]);
    manager.switchTab(sessionId, other);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true });
    manager.switchTab(sessionId, elsewhere);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: false });
  });

  it('cleans the site once the page is gone, and lets go of a page of the site loaded meanwhile that no service worker loaded', async () => {
    const { residue, cleared, file } = testResidue();
    const { manager, sessionId, page } = await openPage(residue);
    manager.markAgentPage(sessionId, 'scripted');
    page.load(`${SITE}/login`);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true });
    await settled();
    await settled();
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: false });
    expect(cleared).toEqual([SITE, SITE]);
    expect(onFile(file)).toEqual([]);
    expect(residue.held(SITE)).toBe(false);
  });

  it('keeps a page of the site a service worker loaded while the site was held, and cleans the site only once that page is gone too', async () => {
    let finish!: () => void;
    const { residue, cleared, file } = testResidue(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const { manager, sessionId, page } = await openPage(residue);
    manager.markAgentPage(sessionId, 'scripted');
    page.nextByWorker = true;
    page.load(`${SITE}/login`);
    finish();
    await settled();
    await settled();
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true });
    expect(onFile(file)).toEqual([SITE]);
    expect(manager.refusesWorkerScript(`${SITE}/sw.js`, { 'Service-Worker': 'script' })).toBe(true);

    page.load('https://elsewhere.example.net/');
    finish();
    await settled();
    expect(cleared).toEqual([SITE, SITE]);
    expect(onFile(file)).toEqual([]);
    page.load(`${SITE}/login`);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: false });
  });

  it('refuses service worker scripts of a held site only', async () => {
    const { residue } = testResidue(() => new Promise<void>(() => undefined));
    const { manager, sessionId } = await openPage(residue);
    const worker = { 'Service-Worker': 'script' };
    expect(manager.refusesWorkerScript(`${SITE}/sw.js`, worker)).toBe(false);
    manager.markAgentPage(sessionId, 'scripted');
    expect(manager.refusesWorkerScript(`${SITE}/sw.js`, worker)).toBe(true);
    expect(manager.refusesWorkerScript(`${SITE}/sw.js`, { 'service-worker': 'script' })).toBe(true);
    expect(manager.refusesWorkerScript(`${SITE}/app.js`, {})).toBe(false);
    expect(manager.refusesWorkerScript('https://elsewhere.example.net/sw.js', worker)).toBe(false);
  });

  it('cleans the site when the tab closes, and only once no page that ran a script on it is open', async () => {
    const { residue, cleared } = testResidue();
    const { manager, sessionId } = await openPage(residue);
    manager.markAgentPage(sessionId, 'scripted');
    const second = manager.createTab(sessionId, `${SITE}/other`);
    views[views.length - 1].webContents.load(`${SITE}/other`);
    manager.switchTab(sessionId, second);
    manager.markAgentPage(sessionId, 'scripted');
    const first = manager.getTabList(sessionId).tabs[0].id;

    manager.closeTab(sessionId, first);
    await settled();
    expect(cleared).toEqual([]);
    manager.closeSession(sessionId);
    await settled();
    expect(cleared).toEqual([SITE]);
  });

  it('keeps a site it could not clean held, and cleans it at the next start', async () => {
    const failing = testResidue(async () => {
      throw new Error('storage busy');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { manager, sessionId, page } = await openPage(failing.residue);
    manager.markAgentPage(sessionId, 'scripted');
    page.load('https://elsewhere.example.net/');
    await settled();
    page.load(`${SITE}/login`);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true });

    const cleaned: string[] = [];
    const nextStart = new ScriptResidue({ file: () => failing.file, clear: async (origin) => void cleaned.push(origin), clearAll: async () => void cleaned.push('*') });
    expect(nextStart.held(SITE)).toBe(true);
    await nextStart.cleanLeftOver();
    expect(cleaned).toEqual([SITE]);
    expect(nextStart.held(SITE)).toBe(false);
    expect(onFile(failing.file)).toEqual([]);
    vi.restoreAllMocks();
  });

  it('holds the site a blob: or about:blank page belongs to, whatever its address says', async () => {
    const { residue, file } = testResidue(() => new Promise<void>(() => undefined));
    const { manager, sessionId, page } = await openPage(residue);
    for (const [url, origin] of [[`blob:${SITE}/0f3c`, SITE], ['about:blank', SITE]] as const) {
      page.load(url, '<p>made by the page</p>');
      page.originOf = origin;
      manager.markAgentPage(sessionId, 'scripted');
      expect([url, onFile(file)]).toEqual([url, [SITE]]);
      expect(manager.refusesWorkerScript(`${SITE}/sw.js`, { 'Service-Worker': 'script' })).toBe(true);
    }
  });

  it('runs no script on a page whose site it cannot read', async () => {
    const { residue } = testResidue();
    const { manager, sessionId, page } = await openPage(residue);
    Object.defineProperty(page, 'mainFrame', { get: () => undefined });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(() => manager.markAgentPage(sessionId, 'scripted')).toThrow('could not tell which site');
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: false });
    vi.restoreAllMocks();
  });

  it('notes no site for a page with no web origin', async () => {
    const { residue, file } = testResidue();
    const { manager, sessionId, page } = await openPage(residue);
    page.load('about:blank', '');
    manager.markAgentPage(sessionId, 'scripted');
    expect(onFile(file)).toEqual([]);
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true });
  });
});

describe('the text of a button or link, cut for the list of elements', () => {
  const textsOf = async (html: string) => {
    const { manager, sessionId, page } = await openPage();
    const { document, HTMLElement } = page.dom.window as unknown as { document: Document; HTMLElement: typeof globalThis.HTMLElement };
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { get: () => document.body });
    document.body.innerHTML = html;
    const found = (await manager.getInteractiveElements(sessionId, (text) => text.replaceAll(SECRET, '[hidden]'))) as { buttons: { text: string }[]; links: { text: string }[] };
    return [...found.buttons, ...found.links].map(({ text }) => text);
  };

  it.each([95, 99, 100])('holds no part of a stored secret that begins at character %i', async (at) => {
    const before = 'x'.repeat(at);
    const shown = `${before}[hidden]`.slice(0, 100);
    expect(await textsOf(`<button>${before}${SECRET} y</button><a href="/a">${before}${SECRET}</a>`)).toEqual([shown, shown]);
  });

  it('holds none either when many others were hidden before it', async () => {
    const [text] = await textsOf(`<button>${SECRET.repeat(2_000)}</button>`);
    expect(text.replaceAll('[hidden]', '')).not.toMatch(/[s3cret]{3}/);
    expect(await textsOf(`<button>Copy ${SECRET}</button>`)).toEqual(['Copy [hidden]']);
  });
});

describe('a request made while the tab loads the next page', () => {
  const OTHER = 'https://other.example.net/login';
  const field = (page: FakeWebContents) => page.dom.window.document.querySelector<HTMLInputElement>('#pw')!.value;

  it("runs an agent's script, fill, read, element list and element click only in the page it was checked on, never the next one", async () => {
    const { manager, sessionId, page } = await openPage();
    const finish = page.begin(OTHER);
    const outcomes = [
      manager.executeJs(sessionId, "document.title = 'ran'"),
      manager.fillInput(sessionId, '#pw', SECRET, true),
      manager.readContent(sessionId),
      manager.getInteractiveElements(sessionId),
      manager.clickElement(sessionId, '#user'),
    ].map((run) => run.then(() => 'ran', (err: Error) => err.message));
    await settled();
    finish();
    expect(await Promise.all(outcomes)).toEqual(Array(5).fill(PAGE_CHANGED));
    expect(page.url).toBe(OTHER);
    expect(page.dom.window.document.title).toBe('');
    expect(field(page)).toBe('');
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: false, secretTyped: false });
  });

  it('waits for the page it was checked on to finish loading, and runs there', async () => {
    const { manager, sessionId, page } = await openPage();
    const done = page.stillLoading();
    const ran = manager.executeJs(sessionId, 'location.href');
    await settled();
    done();
    expect(await ran).toBe('https://portal.example.com/login');
  });

  it("fills a login only into the page found on the login's site, not the page a navigation brings in after", async () => {
    const { manager, sessionId, page } = await openPage();
    let finish = () => undefined as void;
    // The tab starts loading another page once the fields are found, before the fill goes out.
    page.onScript = () => {
      page.onScript = null;
      finish = page.begin(OTHER);
    };
    const filled = manager.executeAutofill(sessionId, 'user', SECRET, { usernameSelector: '#user', passwordSelector: '#pw' }, 'https://portal.example.com', async () => true);
    await settled();
    finish();
    const result = await filled;
    expect(page.url).toBe(OTHER);
    expect(field(page)).toBe('');
    expect(result.success).toBe(false);
  });
});

/**
 * The WebView2 helper as WebView2 behaves: a script sent after a navigation starts runs in the next
 * document. The helper numbers each new document, and refuses a script bound to another number or
 * sent while a navigation has not yet reached its document or its end.
 */
class WebView2Helper {
  document = 0;
  url = 'about:blank';
  dom = documentAt('about:blank', '', 0);
  private next: { url: string; request?: string; waiting: { id: string; code: string }[] } | null = null;
  private beforeScript: (() => void) | null = null;
  constructor(private readonly session: InstanceType<typeof WebView2Session>) {
    Object.assign(session as object, { pipe: { destroyed: false, write: (json: string) => queueMicrotask(() => this.receive(JSON.parse(json))) } });
  }
  private send(message: Record<string, unknown>): void {
    (this.session as unknown as { processLine(line: string): void }).processLine(JSON.stringify(message));
  }
  private receive(message: { type: string; id: string; code: string; url: string; document?: number }): void {
    if (message.type === 'navigate') this.begin(message.url, message.id);
    if (message.type !== 'execute_script') return;
    const before = this.beforeScript;
    this.beforeScript = null;
    before?.();
    if (message.document !== undefined && (message.document !== this.document || this.next !== null)) {
      this.send({ type: 'script_result', id: message.id, error: 'page_changed' });
    } else if (this.next) {
      this.next.waiting.push(message);
    } else {
      this.run(message);
    }
  }
  private run({ id, code }: { id: string; code: string }): void {
    this.send({ type: 'script_result', id, result: JSON.stringify(this.dom.window.eval(code) ?? null) });
  }
  /**
   * A navigation starts; `request` is the navigate request that started it. One under way is
   * overtaken: it ends at once, naming no document while the new one is under way.
   */
  begin(url: string, request?: string): void {
    const overtaken = this.next;
    this.next = { url, request, waiting: [] };
    if (overtaken) this.navigationCompleted(overtaken.request, false);
  }
  /** The navigation reaches its new document and loads. */
  finish(): void {
    const { url, request, waiting } = this.next!;
    this.url = url;
    this.sourceChanged(true);
    this.next = null;
    this.contentLoading();
    this.dom = documentAt(url, LOGIN_FORM, 0);
    for (const script of waiting) this.run(script);
    this.navigationCompleted(request, true);
  }
  /** The navigation ends with no new document (canceled, a download, no content). */
  endWithoutDocument(): void {
    const { request, waiting } = this.next!;
    this.next = null;
    for (const script of waiting) this.run(script);
    this.navigationCompleted(request, false);
  }
  /**
   * A back or forward navigation shows `dom` again from the back-forward cache, raising neither
   * NavigationStarting nor ContentLoading, and no SourceChanged when the address is the same.
   */
  restore(url: string, dom: JSDOM): void {
    const sameAddress = url === this.url;
    this.url = url;
    this.dom = dom;
    if (!sameAddress) this.sourceChanged(true);
    this.navigationCompleted(undefined, true);
  }
  /** WebView2 raises `events` after the app sends its next script and before the helper reads it. */
  beforeNextScript(events: () => void): void {
    this.beforeScript = events;
  }

  // The helper's handlers for those events, as in WebView2Host.cs.
  private sourceChanged(isNewDocument: boolean): void {
    if (!isNewDocument) return;
    this.document += 1;
    if (this.next === null) this.navigationEnd(undefined, true);
  }
  private contentLoading(): void {
    this.document += 1;
  }
  private navigationCompleted(request: string | undefined, success: boolean): void {
    this.document += 1;
    this.navigationEnd(request, success);
  }
  private navigationEnd(request: string | undefined, success: boolean): void {
    this.send({ type: 'navigation_completed', id: request, url: this.url, success, ...(this.next === null ? { document: this.document } : {}) });
  }
}

describe('a request made while a WebView2 page loads the next one', () => {
  const LOGIN = 'https://portal.example.com/login';
  const OTHER = 'https://other.example.net/login';


  async function openWebView2() {
    const win = mainWindow();
    const manager = new WebSessionManager(() => win as never, { window: () => mainWindow() as never }, undefined, testResidue().residue);
    const session = new WebView2Session('wv2-session');
    const helper = new WebView2Helper(session);
    (manager as unknown as { wv2Sessions: Map<string, unknown> }).wv2Sessions.set(session.sessionId, session);
    helper.begin(LOGIN);
    helper.finish();
    return { manager, sessionId: session.sessionId, session, helper };
  }

  const field = (helper: WebView2Helper) => helper.dom.window.document.querySelector<HTMLInputElement>('#pw')!.value;

  it("fills, types and runs an agent's script only in the page it was checked on, never the next one", async () => {
    const { manager, sessionId, session, helper } = await openWebView2();
    expect(session.currentUrl).toBe(LOGIN);
    helper.begin(OTHER);
    const outcomes = [
      manager.fillInput(sessionId, '#pw', SECRET, true),
      manager.typeText(sessionId, SECRET),
      manager.executeJs(sessionId, "document.title = 'ran'"),
    ].map((run) => run.then(() => 'ran', (err: Error) => err.message));
    await settled();
    helper.finish();
    expect(await Promise.all(outcomes)).toEqual(Array(3).fill(PAGE_CHANGED));
    expect(field(helper)).toBe('');
    expect(helper.dom.window.document.title).toBe('');
  });

  it('runs them in the page shown once its navigation finished', async () => {
    const { manager, sessionId, helper } = await openWebView2();
    helper.begin(OTHER);
    helper.finish();
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    expect(field(helper)).toBe(SECRET);
  });

  it.each([
    ['another address', 'https://portal.example.com/account'],
    ['the same address', LOGIN],
  ])('never fills a page brought back from the back-forward cache at %s with what was checked on the page before it', async (_, next) => {
    const { manager, sessionId, session, helper } = await openWebView2();
    const earlier = helper.dom;
    helper.begin(next);
    helper.finish();
    expect(session.currentUrl).toBe(next);
    helper.beforeNextScript(() => helper.restore(LOGIN, earlier));
    const outcome = await manager.fillInput(sessionId, '#pw', SECRET, true).then(() => 'ran', (err: Error) => err.message);
    expect(outcome).toBe(PAGE_CHANGED);
    expect(helper.dom).toBe(earlier);
    expect(field(helper)).toBe('');
    expect(session.currentUrl).toBe(LOGIN);
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    expect(field(helper)).toBe(SECRET);
  });
});

describe('website_navigate on WebView2', () => {
  const START = 'https://portal.example.com/login';

  async function openWebView2() {
    const win = mainWindow();
    const manager = new WebSessionManager(() => win as never, { window: () => mainWindow() as never }, undefined, testResidue().residue);
    const session = new WebView2Session('wv2-navigate');
    const helper = new WebView2Helper(session);
    (manager as unknown as { wv2Sessions: Map<string, unknown> }).wv2Sessions.set(session.sessionId, session);
    helper.begin(START);
    helper.finish();
    return { manager, sessionId: session.sessionId, helper };
  }

  const tracked = (run: Promise<void>) => {
    const state = { done: false };
    void run.then(() => void (state.done = true));
    return state;
  };

  it('ends when its own navigation ends, not when one the page started before it does', async () => {
    const { manager, sessionId, helper } = await openWebView2();
    helper.begin('https://portal.example.com/redirecting');
    // The page's own navigation is overtaken by the one asked for, and ends first.
    const navigation = tracked(manager.navigate(sessionId, 'https://portal.example.com/home'));
    await settled();
    expect(navigation.done).toBe(false);
    helper.finish();
    await settled();
    expect(navigation.done).toBe(true);
  });

  it('answers before the agent helper gives up on the request, even when the page never finishes', async () => {
    vi.useFakeTimers();
    const { manager, sessionId } = await openWebView2();
    const navigation = tracked(manager.navigate(sessionId, 'https://portal.example.com/slow'));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1_000);
    expect(navigation.done).toBe(true);
  });

  it('keeps page scripts working once a navigation ends with no new document', async () => {
    const { manager, sessionId, helper } = await openWebView2();
    helper.begin('https://portal.example.com/report.pdf');
    helper.endWithoutDocument();
    await manager.fillInput(sessionId, '#pw', SECRET, true);
    expect(helper.dom.window.document.querySelector<HTMLInputElement>('#pw')!.value).toBe(SECRET);
  });
});

describe('website_navigate on Chromium', () => {
  it('answers before the agent helper gives up on the request, even when the page never finishes', async () => {
    vi.useFakeTimers();
    const { manager, sessionId, page } = await openPage();
    page.loadURL = () => new Promise(() => undefined);
    const state = { done: false };
    void manager.navigate(sessionId, 'https://portal.example.com/slow').then(() => void (state.done = true));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1_000);
    expect(state.done).toBe(true);
  });
});
