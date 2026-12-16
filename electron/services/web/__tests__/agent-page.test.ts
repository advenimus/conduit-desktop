// @vitest-environment node
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A page's input fields by selector, as the fill script finds them. */
class FakeInput {
  private stored = '';
  constructor(readonly type: string) {}
  get value(): string {
    return this.stored;
  }
  set value(v: string) {
    this.stored = v;
  }
  dispatchEvent(): boolean {
    return true;
  }
}

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  url = '';
  fields: Record<string, FakeInput> = {};
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  isDestroyed = () => false;
  setUserAgent = () => undefined;
  setBackgroundThrottling = () => undefined;
  setWindowOpenHandler = () => undefined;
  getURL = () => this.url;
  getTitle = () => '';
  loadURL = async (url: string) => {
    this.url = url;
  };
  /** Runs the script against the fake page, as the renderer would. */
  executeJavaScript = async (script: string) => {
    this.sent.push([0, script]);
    const fields = this.fields;
    return vm.runInNewContext(script, {
      window: { HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeInput },
      HTMLInputElement: FakeInput,
      Event: class {},
      document: { querySelector: (selector: string) => fields[selector] ?? null },
    });
  };

  /** Scripts sent to the page, in the order they went: [world, code], world 0 for the page's own. */
  sent: [number, string][] = [];
  /** Whether the page still holds what was typed into it, as Conduit's check finds it. */
  stillHolds = true;
  /** How many times Conduit checked the page for what was typed into it. */
  checks = 0;
  executeJavaScriptInIsolatedWorld = async (world: number, scripts: { code: string }[]) => {
    if (scripts.some(({ code }) => code.startsWith(PRESENCE_START))) {
      this.checks += 1;
      return this.stillHolds;
    }
    for (const { code } of scripts) this.sent.push([world, code]);
    return undefined;
  };

  /** The tab loads another document. */
  load(url: string): void {
    this.url = url;
    this.emit('did-navigate', {}, url);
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
const { COPY_GUARD_WORLD, copyGuardScript } = await import('../copy-guard.js');
const { presenceScript } = await import('../page-secret.js');
const PRESENCE_START = presenceScript([]).slice(0, 40);

function mainWindow() {
  return {
    contentView: { addChildView: () => undefined, removeChildView: () => undefined },
    isDestroyed: () => false,
    isVisible: () => true,
    webContents: { send: () => undefined, getZoomFactor: () => 1 },
  };
}

async function openPage() {
  const win = mainWindow();
  const manager = new WebSessionManager(() => win as never, { window: () => mainWindow() as never });
  const sessionId = manager.createSession('https://portal.example.com/login');
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  const page = views[views.length - 1].webContents;
  page.load('https://portal.example.com/login');
  page.fields = { '#pw': new FakeInput('password'), '#user': new FakeInput('text') };
  return { manager, sessionId, page };
}

beforeEach(() => {
  views.length = 0;
  clip.text = '';
});

/** Lets the checks and sends a step started settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('what agents did to the page in a tab', () => {
  it('starts with nothing, and keeps a script run and a typed secret until the tab loads another page', async () => {
    const { manager, sessionId, page } = await openPage();
    const first = manager.agentPage(sessionId)!;
    expect(first).toMatchObject({ scripted: false, secretTyped: false });

    manager.markAgentPage(sessionId, 'scripted');
    manager.markAgentPage(sessionId, 'secret');
    expect(manager.agentPage(sessionId)).toEqual({ key: first.key, checkable: true, scripted: true, secretTyped: true, secretInAddress: false, anyPageHoldsSecret: true });

    page.emit('did-navigate-in-page', {}, 'https://portal.example.com/login#step2');
    expect(manager.agentPage(sessionId)).toMatchObject({ scripted: true, secretTyped: true });

    page.load('https://portal.example.com/home');
    const next = manager.agentPage(sessionId)!;
    expect(next).toMatchObject({ scripted: false, secretTyped: false });
    expect(next.key).not.toBe(first.key);
  });

  it('carries the values typed into a page for one page only, so an address that holds one shows', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass']);
    page.load('https://portal.example.com/login?pw=s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, secretInAddress: true });
    page.load('https://portal.example.com/home?pw=s3cret+pass');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });
  });

  it("on a page an agent reached, starts the page's copy guard with the typed values when a secret is typed, before the secret is sent", async () => {
    const { manager, sessionId, page } = await openPage();
    page.fields['#pw'] = new FakeInput('password');
    await manager.beforeAgentRequest(sessionId);
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    await manager.fillInput(sessionId, '#pw', 's3cret pass', true);
    expect(page.sent.map(([world]) => world)).toEqual([COPY_GUARD_WORLD, 0]);
    expect(page.sent[0][1]).toBe(copyGuardScript(['s3cret pass']));
    manager.markAgentPage(sessionId, 'scripted');
    expect(page.sent).toHaveLength(2);
  });

  it('limits a page only the user uses in nothing: no copy guard, and the page may write to the clipboard', async () => {
    const { manager, sessionId, page } = await openPage();
    const contents = page as unknown as { id: number };
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    expect(page.sent).toEqual([]);
    expect(manager.pageHoldsSecret(contents)).toBe(false);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: true });
  });

  it("starts the limits when an agent's request reaches the page, before the request runs", async () => {
    const { manager, sessionId, page } = await openPage();
    const contents = page as unknown as { id: number };
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    await manager.beforeAgentRequest(sessionId);
    expect(page.sent).toEqual([[COPY_GUARD_WORLD, copyGuardScript(['s3cret pass'])]]);
    expect(manager.pageHoldsSecret(contents)).toBe(true);
    expect(manager.pageHoldsSecret({ id: -1 })).toBe(false);
    expect(manager.pageHoldsSecret(null)).toBe(false);
    page.load('https://portal.example.com/home');
    expect(manager.pageHoldsSecret(contents)).toBe(false);
  });

  it('says a page holds a secret while any tab of any web session does, and through the page after the filled one', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass']);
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

  it('carries nothing from a page no secret was typed into', async () => {
    const { manager, sessionId, page } = await openPage();
    page.load('https://portal.example.com/login?pw=anything');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretInAddress: false });
  });
});

describe('filling a field', () => {
  it('fills only a password field when told to, checked by the script that fills it', async () => {
    const { manager, sessionId, page } = await openPage();
    expect(await manager.fillInput(sessionId, '#user', 'not-for-a-text-field', true)).toBe('not_password');
    expect(page.fields['#user'].value).toBe('');
    expect(await manager.fillInput(sessionId, '#pw', 'for-the-password-field', true)).toBe(true);
    expect(page.fields['#pw'].value).toBe('for-the-password-field');
  });

  it('fills any field otherwise, and says when there is none', async () => {
    const { manager, sessionId, page } = await openPage();
    expect(await manager.fillInput(sessionId, '#user', 'admin')).toBe(true);
    expect(page.fields['#user'].value).toBe('admin');
    expect(await manager.fillInput(sessionId, '#missing', 'admin', true)).toBe(false);
  });
});

describe('a single-page app the login was filled into', () => {
  /** The password filled into the login form by a fill that is done, as an agent's fill or Conduit's own does. */
  async function filledLogin() {
    const opened = await openPage();
    opened.manager.markAgentPage(opened.sessionId, 'secret', ['s3cret pass'], 'fill');
    await opened.manager.fillInput(opened.sessionId, '#pw', 's3cret pass', true);
    return opened;
  }

  it('stops holding the secret once it signed in with no new page and the value is gone', async () => {
    const { manager, sessionId, page } = await filledLogin();
    page.stillHolds = false;
    await manager.beforeAgentRequest(sessionId);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false, anyPageHoldsSecret: false });
    expect(manager.pageHoldsSecret(page as unknown as { id: number })).toBe(false);
  });

  it('checks again when the app changes its route', async () => {
    const { manager, sessionId, page } = await filledLogin();
    page.stillHolds = false;
    page.emit('did-navigate-in-page', {}, 'https://portal.example.com/#/dashboard');
    await settled();
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false });
  });

  it('keeps holding it while the field is still filled or the page shows the value', async () => {
    const { manager, sessionId, page } = await filledLogin();
    await manager.beforeAgentRequest(sessionId);
    expect(page.checks).toBe(1);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: true });
    expect(manager.pageHoldsSecret(page as unknown as { id: number })).toBe(true);
  });

  it('keeps holding it while the fill is on its way, whatever a check finds', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    page.stillHolds = false;
    await manager.beforeAgentRequest(sessionId);
    expect(page.checks).toBe(0);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: true });
  });

  it('keeps holding a value typed as keys until the tab loads another page', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'keys');
    page.stillHolds = false;
    await manager.beforeAgentRequest(sessionId);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: true });
    page.load('https://portal.example.com/home');
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: false });
  });

  it('keeps a value filled into a field that is not a password field, which the page may show elsewhere unseen', async () => {
    const { manager, sessionId, page } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    await manager.fillInput(sessionId, '#user', 's3cret pass');
    page.stillHolds = false;
    await manager.beforeAgentRequest(sessionId);
    expect(manager.agentPage(sessionId)).toMatchObject({ secretTyped: true });
  });
});

describe('the clipboard while an agent works', () => {
  it('drops a value typed into a page an agent reached before any agent request runs, wherever it acts', async () => {
    const { manager, sessionId } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    clip.text = 'pw: s3cret pass';
    await manager.beforeAgentRequest(null);
    expect(clip.text).toBe('pw: s3cret pass');

    await manager.beforeAgentRequest(sessionId);
    expect(clip.text).toBe('');
    clip.text = 's3cret pass';
    await manager.beforeAgentRequest('an-rdp-session');
    expect(clip.text).toBe('');
  });

  it('leaves anything else on the clipboard alone', async () => {
    const { manager, sessionId } = await openPage();
    manager.markAgentPage(sessionId, 'secret', ['s3cret pass'], 'fill');
    clip.text = 'order 1234';
    await manager.beforeAgentRequest(sessionId);
    expect(clip.text).toBe('order 1234');
  });
});
