// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const FAKE_USER = 'fake-user';
const FAKE_PASSWORD = 'fake-password-for-tests';

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  url = '';
  readonly scripts: string[] = [];
  /** How many documents the tab loaded; each is a new history entry. */
  loads = 0;
  readonly navigationHistory = {
    canGoBack: () => true,
    canGoForward: () => true,
    goBack: () => undefined,
    goForward: () => undefined,
    getActiveIndex: () => this.loads - 1,
    length: () => this.loads,
  };
  sendInputEvent = () => undefined;
  insertText = async () => undefined;
  reload = () => undefined;
  getTitle = () => '';
  isDestroyed = () => false;
  /** Each page here loads at once. */
  isLoadingMainFrame = () => false;
  setUserAgent = () => undefined;
  setBackgroundThrottling = () => undefined;
  setWindowOpenHandler = (fn: (details: { url: string; disposition: string }) => unknown) => {
    this.openHandler = fn;
  };
  openHandler: ((details: { url: string; disposition: string }) => unknown) | null = null;
  /** Whether the page still holds the password, as Conduit's check finds it. */
  stillHolds = true;
  /** Whether the password field the login is filled into is a password field. */
  passwordField = true;
  /** Copy guard scripts sent to Conduit's own world in the page. */
  readonly guarded: string[] = [];
  executeJavaScriptInIsolatedWorld = async (_world: number, scripts: { code: string }[]) => {
    const code = scripts.map((s) => s.code).join('\n');
    if (code.startsWith(END_CHECK_START)) return !this.stillHolds;
    if (code === LOAD_TYPE_SCRIPT) return 0;
    if (code.startsWith(LOGIN_FILL_START)) return this.fill(code);
    if (code.startsWith(FIELD_FILL_START)) return { filled: true, password: false };
    this.guarded.push(code);
    return undefined;
  };
  getURL = () => this.url;
  get mainFrame() {
    return { origin: /^https?:/.test(this.url) ? new URL(this.url).origin : 'null' };
  }
  loadURL = async (url: string) => {
    this.url = url;
  };
  discovery = { usernameField: '#user', passwordField: '#pass' as string | null, submitButton: null, isMultiStep: false };
  /** Runs after the username is filled, before anything else happens on the page. */
  afterUsername: (() => void) | null = null;
  executeJavaScript = async (script: string) => {
    this.scripts.push(script);
    return JSON.stringify(this.discovery);
  };

  /** Conduit's login fill, run in its own world. */
  private fill(script: string): string {
    this.scripts.push(script);
    if (script.includes(FAKE_PASSWORD)) return JSON.stringify({ fieldsFilled: ['password'], passwordField: this.passwordField });
    this.afterUsername?.();
    return JSON.stringify({ fieldsFilled: ['username'], passwordField: false });
  }

  /** A page finished loading at `url` (after any redirects). */
  finishLoad(url: string): void {
    this.url = url;
    this.loads += 1;
    this.emit('did-navigate', {}, url);
    this.emit('did-finish-load');
  }

  get filled(): boolean {
    return this.scripts.some((s) => s.includes(FAKE_PASSWORD));
  }

  get usernameFilled(): boolean {
    return this.scripts.some((s) => s.includes(FAKE_USER));
  }
}

const views: { webContents: FakeWebContents }[] = [];

/** The questions the main process asked the user, and the button the user presses (0 is Fill). */
const questions = {
  asked: [] as { message: string; detail: string }[],
  response: 1,
  /** Runs while the question is open, before the user answers. */
  whileOpen: null as (() => void) | null,
  async answer(options: { message: string; detail: string }) {
    this.asked.push(options);
    this.whileOpen?.();
    return { response: this.response };
  },
};

vi.mock('electron', () => {
  class WebContentsView {
    readonly webContents = new FakeWebContents();
    constructor() {
      views.push(this);
    }
    setBounds() {}
  }
  return {
    ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
    dialog: { showMessageBox: async (...args: unknown[]) => questions.answer(args[args.length - 1] as { message: string; detail: string }) },
    shell: {},
    clipboard: { readText: async () => '', clear: () => undefined },
    app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app', isPackaged: false },
    session: { defaultSession: { on: () => undefined } },
    BrowserWindow: class { static fromWebContents() { return null; } },
    WebContentsView,
  };
});
vi.mock('sharp', () => ({ default: () => ({}) }));
// These tests are about which page is filled; the pattern runs in this thread so `settle` covers it (the worker has its own tests).
vi.mock('../login-pattern-match.js', () => ({
  appLoginPatternMatcher: () => ({ matches: async (pattern: string, page: string | null) => page !== null && new RegExp(pattern).test(page), stop: () => undefined }),
}));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
let state: ReturnType<typeof fakeState>;
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => state } }));

const { WebSessionManager } = await import('../manager.js');
const { ScriptResidue } = await import('../script-residue.js');
const residueDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-residue-'));
let residueFiles = 0;
afterAll(() => fs.rmSync(residueDir, { recursive: true, force: true }));
const { SessionRegistry } = await import('../../session-record.js');
const { SessionDrivers } = await import('../../session-drivers.js');
const { OpenVaultRegistry } = await import('../../open-vaults.js');
const { registerWebHandlers } = await import('../../../ipc/web.js');
const { runAsCaller } = await import('../../request-caller.js');
const { endCheckScript, LOAD_TYPE_SCRIPT } = await import('../page-secret.js');
const END_CHECK_START = endCheckScript([], []).slice(0, 40);
const { fieldFillScript, loginFillScript } = await import('../field-fill.js');
const LOGIN_FILL_START = loginFillScript(null, null, null, null).slice(0, 20);
const FIELD_FILL_START = fieldFillScript('', '', false).slice(0, 20);

const SITE = 'https://app.example.com';
const ELSEWHERE = 'https://elsewhere.example.net/';
let ENTRY: { id: string; name: string; entry_type: string; host: string | null; config: Record<string, unknown> };

function fakeMainWindow() {
  return {
    contentView: { addChildView: () => undefined, removeChildView: () => undefined },
    isDestroyed: () => false,
    isVisible: () => true,
    webContents: { send: () => undefined, getZoomFactor: () => 1 },
  };
}

function assetVault(password = FAKE_PASSWORD) {
  return {
    isUnlocked: () => true,
    getEntry: (id: string) => {
      if (id !== ENTRY.id) throw new Error('not found');
      return ENTRY;
    },
    getEntryMeta: (id: string) => {
      if (id !== ENTRY.id) throw new Error('not found');
      return ENTRY;
    },
    resolveCredential: (id: string) => (id === ENTRY.id ? { username: FAKE_USER, password, source_entry_id: null } : null),
  };
}

function fakeState() {
  const mainWindow = fakeMainWindow();
  const openVaults = new OpenVaultRegistry<ReturnType<typeof assetVault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: assetVault() });
  const mcpConnections = new SessionRegistry();
  return {
    openVaults,
    mcpConnections,
    sessionDrivers: new SessionDrivers(mcpConnections),
    chatSessionIdle: { touched: () => undefined },
    vault: { isUnlocked: () => true },
    teamVaultManager: { getActiveVaultId: () => null as string | null },
    getMainWindow: () => mainWindow,
    webManager: new WebSessionManager(() => mainWindow as never, { window: () => fakeMainWindow() as never }, undefined, new ScriptResidue({
      file: ((own) => {
        fs.writeFileSync(own, '[]');
        return () => own;
      })(path.join(residueDir, `sites-${++residueFiles}.json`)),
      clear: async () => undefined,
      clearAll: async () => undefined,
    })),
  };
}

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};
const lastView = () => views[views.length - 1].webContents;

async function userOpensAsset(): Promise<{ sessionId: string; firstTab: FakeWebContents }> {
  const sessionId = (await invoke('web_session_create', { url: `${SITE}/login`, vaultId: 'lin-A', entryId: ENTRY.id })) as string;
  await invoke('web_session_create_webview', { sessionId, x: 0, y: 0, width: 800, height: 600 });
  return { sessionId, firstTab: lastView() };
}

beforeEach(() => {
  questions.asked = [];
  questions.response = 1;
  questions.whileOpen = null;
  ENTRY = { id: 'e-site', name: 'App', entry_type: 'web', host: SITE, config: {} };
  handlers.clear();
  views.length = 0;
  state = fakeState();
  registerWebHandlers();
});

const asAgent = <T>(fn: () => T): T => runAsCaller('outside', fn);

describe('logging in on page load', () => {
  it('a tab the user opened is filled on the saved site', async () => {
    const { firstTab } = await userOpensAsset();

    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(firstTab.filled).toBe(true);
  });

  it('a tab the user opened is not filled on load at another address', async () => {
    const { firstTab } = await userOpensAsset();

    firstTab.finishLoad('https://sso.example.org/login');
    await settle();

    expect(firstTab.filled).toBe(false);
    expect(firstTab.usernameFilled).toBe(false);
  });

  it("a sign-in page at another address is not filled on load, even when it matches the entry's login address pattern", async () => {
    ENTRY.config = { autofill: { loginUrlPattern: 'login' } };
    const { firstTab } = await userOpensAsset();

    firstTab.finishLoad('https://sso.example.org/login');
    await settle();

    expect(firstTab.filled).toBe(false);
  });

  it("on the saved site, only a page on the entry's login address pattern is filled on load", async () => {
    ENTRY.config = { autofill: { loginUrlPattern: '/login' } };
    const home = (await userOpensAsset()).firstTab;
    home.finishLoad(`${SITE}/home`);
    await settle();
    expect(home.filled).toBe(false);

    const login = (await userOpensAsset()).firstTab;
    login.finishLoad(`${SITE}/login`);
    await settle();
    expect(login.filled).toBe(true);
  });

  it('a tab the user opens later is filled on load only on the saved site', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/login`);

    await invoke('web_session_create_tab', { sessionId, url: ELSEWHERE });
    const elsewhere = lastView();
    elsewhere.finishLoad(ELSEWHERE);
    await invoke('web_session_create_tab', { sessionId, url: `${SITE}/login` });
    const onSite = lastView();
    onSite.finishLoad(`${SITE}/login`);
    await settle();

    expect(elsewhere.filled).toBe(false);
    expect(onSite.filled).toBe(true);
  });

  it('a tab an agent opened on another site gets no login', async () => {
    const { sessionId } = await userOpensAsset();

    asAgent(() => state.webManager.createTab(sessionId, ELSEWHERE));
    const agentTab = lastView();
    agentTab.finishLoad(ELSEWHERE);
    await settle();

    expect(agentTab.filled).toBe(false);
    expect(agentTab.usernameFilled).toBe(false);
  });

  it('a tab an in-app agent opened on another site gets no login', async () => {
    const { sessionId } = await userOpensAsset();

    runAsCaller('conduit', () => state.webManager.createTab(sessionId, ELSEWHERE));
    const agentTab = lastView();
    agentTab.finishLoad(ELSEWHERE);
    await settle();

    expect(agentTab.filled).toBe(false);
  });

  it('a tab an agent opened on the saved site is filled', async () => {
    const { sessionId } = await userOpensAsset();

    asAgent(() => state.webManager.createTab(sessionId, `${SITE}/login`));
    const agentTab = lastView();
    agentTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(agentTab.filled).toBe(true);
  });

  it('the decision uses the page that loaded, not the address the agent asked for', async () => {
    const { sessionId } = await userOpensAsset();

    asAgent(() => state.webManager.createTab(sessionId, `${SITE}/go`));
    const redirected = lastView();
    redirected.finishLoad(ELSEWHERE);
    asAgent(() => state.webManager.createTab(sessionId, ELSEWHERE));
    const landedOnSite = lastView();
    landedOnSite.finishLoad(`${SITE}/login`);
    await settle();

    expect(redirected.filled).toBe(false);
    expect(landedOnSite.filled).toBe(true);
  });

  it('an agent that navigates the user tab before its first page loads gets no login there', async () => {
    const { sessionId, firstTab } = await userOpensAsset();

    await asAgent(() => state.webManager.navigate(sessionId, ELSEWHERE));
    firstTab.finishLoad(ELSEWHERE);
    await settle();

    expect(firstTab.filled).toBe(false);
  });

  it('the login goes into the tab whose page loaded, not the tab in front', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    asAgent(() => state.webManager.createTab(sessionId, ELSEWHERE));
    const agentTab = lastView();

    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(firstTab.filled).toBe(true);
    expect(agentTab.scripts).toEqual([]);
  });

  it('a popup opened by page script in an agent tab is an agent tab', async () => {
    const { sessionId } = await userOpensAsset();
    asAgent(() => state.webManager.createTab(sessionId, `${SITE}/home`));
    const agentTab = lastView();
    agentTab.finishLoad(`${SITE}/home`);

    agentTab.openHandler!({ url: ELSEWHERE, disposition: 'foreground-tab' });
    const popup = lastView();
    popup.finishLoad(ELSEWHERE);
    await settle();

    expect(popup.filled).toBe(false);
  });

  it('a popup from a user tab an agent sent script to is an agent tab', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/home`);
    await asAgent(() => state.webManager.executeJs(sessionId, 'window.open("x")'));

    firstTab.openHandler!({ url: ELSEWHERE, disposition: 'foreground-tab' });
    const popup = lastView();
    popup.finishLoad(ELSEWHERE);
    await settle();

    expect(popup.filled).toBe(false);
  });

  it('a popup from a user tab is not filled on load at another address', async () => {
    const { firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/home`);

    firstTab.openHandler!({ url: 'https://attacker.example/steal', disposition: 'foreground-tab' });
    const popup = lastView();
    popup.finishLoad('https://attacker.example/steal');
    await settle();

    expect(popup.filled).toBe(false);
    expect(popup.usernameFilled).toBe(false);
  });

  it('a popup that redirects away from the saved site is not filled on load', async () => {
    const { firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/home`);

    firstTab.openHandler!({ url: `${SITE}/out`, disposition: 'foreground-tab' });
    const popup = lastView();
    popup.finishLoad('https://attacker.example/landing');
    await settle();

    expect(popup.filled).toBe(false);
  });

  it('a popup to a link into another app opens no tab', async () => {
    const { firstTab } = await userOpensAsset();
    const before = views.length;

    firstTab.openHandler!({ url: 'conduit://auth/callback#user_id=u&session=s', disposition: 'foreground-tab' });

    expect(views.length).toBe(before);
  });

  it('an agent tab is not filled when the asset has no saved site', async () => {
    // With no host the session opens the entry's name, here an address.
    ENTRY.host = null;
    ENTRY.name = `${SITE}/login`;
    const { sessionId } = await userOpensAsset();

    asAgent(() => state.webManager.createTab(sessionId, `${SITE}/login`));
    const agentTab = lastView();
    agentTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(agentTab.filled).toBe(false);
  });

  it('a session an agent made has no asset, so nothing is filled', async () => {
    const sessionId = asAgent(() => state.webManager.createSession(`${SITE}/login`));
    await asAgent(() => state.webManager.createWebview(sessionId, 0, 0, 800, 600));
    const tab = lastView();
    tab.finishLoad(`${SITE}/login`);
    await settle();

    expect(tab.scripts).toEqual([]);
  });

  it('the login comes from the vault the session was opened from', async () => {
    state.openVaults.open({ id: 'tv-other', kind: 'team', vault: assetVault('other-vault-password') });
    const { firstTab } = await userOpensAsset();

    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(firstTab.scripts.some((s) => s.includes(FAKE_PASSWORD))).toBe(true);
    expect(firstTab.scripts.some((s) => s.includes('other-vault-password'))).toBe(false);
  });

  it('nothing is filled once the vault the session was opened from is no longer open', async () => {
    const { firstTab } = await userOpensAsset();
    state.openVaults.close('lin-A');

    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(firstTab.filled).toBe(false);
  });

  it('a two-step login stops before the password when the page leaves the saved site', async () => {
    ENTRY.config = { autofill: { multiStepLogin: true } };
    const { sessionId } = await userOpensAsset();
    asAgent(() => state.webManager.createTab(sessionId, `${SITE}/login`));
    const agentTab = lastView();
    agentTab.discovery = { ...agentTab.discovery, passwordField: null, isMultiStep: true };
    agentTab.afterUsername = () => {
      agentTab.url = ELSEWHERE;
      agentTab.discovery = { ...agentTab.discovery, passwordField: '#pass', isMultiStep: false };
    };

    agentTab.finishLoad(`${SITE}/login`);
    await vi.waitFor(() => expect(agentTab.scripts.length).toBeGreaterThanOrEqual(4), { timeout: 2000 });
    await settle();

    expect(agentTab.usernameFilled).toBe(true);
    expect(agentTab.filled).toBe(false);
  });
});

type Manager = InstanceType<typeof WebSessionManager>;
const DRIVING: [string, (m: Manager, id: string) => unknown][] = [
  ['navigate', (m, id) => m.navigate(id, `${SITE}/home`)],
  ['click', (m, id) => m.click(id, 1, 1)],
  ['typeText', (m, id) => m.typeText(id, 'x')],
  ['sendKey', (m, id) => m.sendKey(id, 'Enter')],
  ['mouseMove', (m, id) => m.mouseMove(id, 1, 1)],
  ['mouseDrag', (m, id) => m.mouseDrag(id, 1, 1, 2, 2)],
  ['mouseScroll', (m, id) => m.mouseScroll(id, 1, 1, 0, 5)],
  ['fillInput', (m, id) => m.fillInput(id, '#q', 'x')],
  ['clickElement', (m, id) => m.clickElement(id, '#go')],
  ['executeJs', (m, id) => m.executeJs(id, '1')],
  ['goBack', (m, id) => m.goBack(id)],
  ['goForward', (m, id) => m.goForward(id)],
  ['reload', (m, id) => m.reload(id)],
];
const READING: [string, (m: Manager, id: string) => unknown][] = [
  ['getUrl', (m, id) => m.getUrl(id)],
  ['getTitle', (m, id) => m.getTitle(id)],
  ['readContent', (m, id) => m.readContent(id)],
  ['getInteractiveElements', (m, id) => m.getInteractiveElements(id)],
];

/** The user presses Autofill in a popup on another address, opened after the agent's call. */
async function autofillPopupAfter(call: (m: Manager, id: string) => unknown): Promise<FakeWebContents> {
  ENTRY.config = { autofill: { enabled: true } };
  const { sessionId, firstTab } = await userOpensAsset();
  firstTab.finishLoad(`${SITE}/home`);
  await asAgent(async () => call(state.webManager, sessionId));
  firstTab.openHandler!({ url: ELSEWHERE, disposition: 'foreground-tab' });
  const popup = lastView();
  popup.finishLoad(ELSEWHERE);
  await settle();
  expect(popup.filled).toBe(false);
  await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });
  return popup;
}

describe('which agent requests make a user tab an agent tab', () => {
  it.each(DRIVING)('%s sends input or script, so it does', async (_name, call) => {
    expect((await autofillPopupAfter(call)).filled).toBe(false);
  });

  it.each(READING)('%s only reads, so it does not', async (_name, call) => {
    expect((await autofillPopupAfter(call)).filled).toBe(true);
  });
});

describe('the Autofill button', () => {
  beforeEach(() => {
    ENTRY.config = { autofill: { enabled: true } };
  });

  it('fills a user tab on another address, as before', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.finishLoad('https://sso.example.org/login');
    await settle();
    firstTab.scripts.length = 0;

    const result = await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });

    expect(result).toMatchObject({ success: true });
    expect(firstTab.filled).toBe(true);
  });

  it('does not fill an agent tab on another site', async () => {
    const { sessionId } = await userOpensAsset();
    asAgent(() => state.webManager.createTab(sessionId, ELSEWHERE));
    const agentTab = lastView();
    agentTab.finishLoad(ELSEWHERE);
    await settle();

    const result = await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });

    expect(result).toMatchObject({ success: false, phase: 'site' });
    expect(agentTab.filled).toBe(false);
  });
});

describe("Conduit's own fill and the agent's reads of the page", () => {
  const page = (sessionId: string) => state.webManager.agentPage(sessionId)!;

  it('marks a page filled on load as holding a secret, before the fill goes out, until the tab loads another page', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    const marked: boolean[] = [];
    const run = firstTab.executeJavaScriptInIsolatedWorld;
    firstTab.executeJavaScriptInIsolatedWorld = async (world: number, scripts: { code: string }[]) => {
      if (scripts.some(({ code }) => code.startsWith(LOGIN_FILL_START) && code.includes(FAKE_PASSWORD))) marked.push(page(sessionId).secretTyped);
      return run(world, scripts);
    };

    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    expect(firstTab.filled).toBe(true);
    expect(marked).toEqual([true]);
    firstTab.finishLoad(`${SITE}/home`);
    expect(page(sessionId).secretTyped).toBe(false);
  });

  it('does not fill on load a page an agent ran a script in', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.url = `${SITE}/login`;
    firstTab.emit('did-navigate', {}, firstTab.url);
    state.webManager.markAgentPage(sessionId, 'scripted');
    firstTab.emit('did-finish-load');
    await settle();

    expect(firstTab.filled).toBe(false);
    expect(page(sessionId).secretTyped).toBe(false);
  });

  async function scriptedLoginPage() {
    ENTRY.config = { autofill: { enabled: true } };
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.url = `${SITE}/login`;
    firstTab.emit('did-navigate', {}, firstTab.url);
    state.webManager.markAgentPage(sessionId, 'scripted');
    firstTab.emit('did-finish-load');
    await settle();
    firstTab.scripts.length = 0;
    return { sessionId, firstTab };
  }

  it('asks before the Autofill button fills a page an agent ran a script in, and Cancel fills nothing', async () => {
    const { sessionId, firstTab } = await scriptedLoginPage();
    questions.response = 1;

    const result = await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });

    expect(questions.asked).toEqual([expect.objectContaining({ message: 'Fill your login into this page?' })]);
    expect(questions.asked[0].detail).toContain('An agent ran a script in this page');
    expect(result).toMatchObject({ success: false, phase: 'declined' });
    expect(firstTab.scripts).toEqual([]);
    expect(page(sessionId).secretTyped).toBe(false);
  });

  it('fills a page an agent ran a script in after the user chooses Fill, asking once, and marks it', async () => {
    const { sessionId, firstTab } = await scriptedLoginPage();
    questions.response = 0;

    const result = await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });

    expect(questions.asked).toHaveLength(1);
    expect(result).toMatchObject({ success: true });
    expect(firstTab.filled).toBe(true);
    expect(page(sessionId).secretTyped).toBe(true);
  });

  it('asks again about the page in front when the page changed while the question was open', async () => {
    const { sessionId, firstTab } = await scriptedLoginPage();
    questions.response = 0;
    questions.whileOpen = () => {
      questions.whileOpen = null;
      firstTab.emit('did-navigate', {}, `${SITE}/login`);
      state.webManager.markAgentPage(sessionId, 'scripted');
    };

    await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });

    expect(questions.asked).toHaveLength(2);
    expect(firstTab.filled).toBe(true);
  });

  it('fills a page no agent ran a script in with no question', async () => {
    ENTRY.config = { autofill: { enabled: true } };
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/login`);
    await settle();
    firstTab.scripts.length = 0;

    expect(await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id })).toMatchObject({ success: true });
    expect(questions.asked).toEqual([]);
  });

  it('carries the filled password one page on, so a page address that holds it can be told apart', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.finishLoad(`${SITE}/login`);
    await settle();

    firstTab.finishLoad(`${SITE}/search?q=${encodeURIComponent(FAKE_PASSWORD)}`);
    expect(page(sessionId)).toMatchObject({ secretTyped: false, secretInAddress: true });
    firstTab.finishLoad(`${SITE}/home`);
    expect(page(sessionId).secretInAddress).toBe(false);
  });

  it('limits nothing for the user, and ends the mark once a single-page app signed in with no new page', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    const contents = firstTab as unknown as { id: number };
    firstTab.finishLoad(`${SITE}/login`);
    await settle();
    expect(page(sessionId).secretTyped).toBe(true);
    expect(firstTab.guarded).toEqual([]);
    expect(state.webManager.pageHoldsSecret(contents)).toBe(false);

    // Signed in: the login form is gone, the address is the same.
    firstTab.stillHolds = false;
    await state.webManager.beforeAgentRequest(sessionId);
    expect(page(sessionId)).toMatchObject({ secretTyped: false, anyPageHoldsSecret: false });
    expect(state.webManager.pageHoldsSecret(contents)).toBe(false);
  });

  it('keeps the mark until a new page when the password went into a field that is not a password field', async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    firstTab.passwordField = false;
    firstTab.finishLoad(`${SITE}/login`);
    await settle();
    firstTab.stillHolds = false;
    await state.webManager.beforeAgentRequest(sessionId);
    expect(page(sessionId).secretTyped).toBe(true);
    firstTab.finishLoad(`${SITE}/home`);
    expect(page(sessionId).secretTyped).toBe(false);
  });

  it('keeps the mark until a new page when the login was filled into a page an agent ran a script in', async () => {
    const { sessionId, firstTab } = await scriptedLoginPage();
    questions.response = 0;
    await invoke('web_session_autofill', { sessionId, entryId: ENTRY.id });
    expect(firstTab.filled).toBe(true);
    firstTab.stillHolds = false;
    await state.webManager.beforeAgentRequest(sessionId);
    expect(page(sessionId).secretTyped).toBe(true);
  });

  it("keeps the mark while the login is still in the page, and starts the limits at an agent's first request", async () => {
    const { sessionId, firstTab } = await userOpensAsset();
    const contents = firstTab as unknown as { id: number };
    firstTab.finishLoad(`${SITE}/login`);
    await settle();
    await state.webManager.beforeAgentRequest(sessionId);
    expect(page(sessionId).secretTyped).toBe(true);
    expect(firstTab.guarded).toHaveLength(1);
    expect(firstTab.guarded[0]).toContain(FAKE_PASSWORD);
    expect(state.webManager.pageHoldsSecret(contents)).toBe(true);
  });
});
