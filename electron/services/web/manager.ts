/**
 * Web session manager using Electron's WebContentsView.
 *
 * This is the PRIMARY motivation for the Tauri-to-Electron migration.
 * WebContentsView.setBounds() works correctly on all platforms, unlike
 * Tauri's child webview Y-positioning bug on macOS (#9611).
 *
 * Port of crates/conduit-web/src/session.rs + src-tauri/src/commands/web.rs
 */

import { guardUserInput } from './agent-input.js';
import { BrowserWindow, WebContentsView, app, clipboard, session as electronSession, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';
import { WebSession, type WebSessionInfo } from './session.js';
import { WebTab, type WebTabInfo } from './tab.js';
import { faviconDataUrl } from './favicon.js';
import type { DiscoveryResult } from './autofill.js';
import type { PickerResult } from './picker.js';
import { resolveWebEngine, type WebEngineType } from './engines/factory.js';
import { WebView2Session } from './webview2-session.js';
import { readSettings } from '../../ipc/settings.js';
import * as autofill from './web-autofill-handler.js';
import * as interaction from './web-interaction.js';
import { mayAutoFillLogin, mayFillLogin, type AutoFillRule } from './autofill-rule.js';
import { appLoginPatternMatcher } from './login-pattern-match.js';
import { assertWebPageAddress, isWebPageAddress, mayFrameNavigate } from './web-address.js';
import { HIDE_NOTHING } from '../secrets/hide-secrets.js';
import { holdsAnyValue } from '../secrets/secret-variants.js';
import { clipboardCall } from '../rdp/clipboard-files.js';
import { acceptedCertificate, certExceptionFor, failedOnShownCertificate, sameCertificate } from './cert-exceptions.js';
import { openDownloadedFile } from '../open-target.js';
import { currentCaller } from '../request-caller.js';
import { capturePageReliably } from './capture.js';
import { SessionEnds, type EndsSessions, type SessionEndedListener } from '../session-ends.js';
import { newHistoryEntry, type FillEnd } from './page-secret.js';
import { ScriptResidue, webOrigin } from './script-residue.js';
import { COPY_GUARD_WORLD } from './copy-guard.js';
import { getDataDir } from '../env-config.js';
import { inCheckedDocument } from './page-document.js';

const PAGE_CLOSED_MESSAGE = 'The page closed itself.';

type Bounds = { x: number; y: number; width: number; height: number };

/** What agents did to the page loaded in a tab now. */
export interface AgentPage {
  /** Changes when the tab loads another page or another tab is in front. */
  readonly key: string;
  /** False where Conduit can't check a field or tell one page from the next (WebView2). */
  readonly checkable: boolean;
  readonly scripted: boolean;
  readonly secretTyped: boolean;
  /** A secret was typed into the page loaded now, whether or not it still shows it; only a new page ends this. */
  readonly secretGiven: boolean;
  /** The address or title of a tab of the session holds a value typed into the page before it. */
  readonly secretInAddress: boolean;
  /**
   * A page of any web session holds a secret typed into it, or carries one from the page before it:
   * the clipboard may hold it too (a site's own copy button), so pasting into any web page asks.
   */
  readonly anyPageHoldsSecret: boolean;
}

/** The hidden window that holds every view not on screen (see session-host.ts). */
export interface ViewHost {
  window(): BrowserWindow;
}

type ViewParent = Pick<BrowserWindow, 'contentView' | 'isDestroyed'>;

/** The main window events that move views between it and the host. */
type WatchedWindow = ViewParent & { on(event: 'show' | 'restore' | 'closed', listener: () => void): unknown };

// A view in the host keeps a non-zero size so it can still be captured and its page lays out as before.
const HOST_VIEW_WIDTH = 1280;
const HOST_VIEW_HEIGHT = 800;

/** Where a login fill put the password (page-secret.ts); `scripted`: an agent ran a script in the page. */
function loginFillEnd(result: autofill.AutofillResult | null, scripted: boolean): FillEnd {
  if (result === null || result.phase === 'error') return 'other';
  if (!result.fieldsFilled.includes('password')) return 'nothing';
  return result.passwordField === true && !scripted ? 'password' : 'other';
}

/**
 * Whether a service worker handled the load of the page, or controls it: run in Conduit's world, where
 * the page can't change the answer. A page with no load record counts as one a worker served.
 */
export const SERVED_BY_WORKER_SCRIPT = `(function () {
  var load = performance.getEntriesByType('navigation')[0];
  return !!navigator.serviceWorker.controller || !load || load.workerStart > 0;
})();`;

/** The file the origins to clean of agent script residue are kept in (script-residue.ts). */
export const SCRIPT_RESIDUE_FILE = 'agent-script-sites.json';

/** The app's residue record: in its data folder, cleaned in the browser session every web page shares. */
export function appScriptResidue(): ScriptResidue {
  return new ScriptResidue({
    file: () => path.join(getDataDir(), SCRIPT_RESIDUE_FILE),
    clear: (origin) => electronSession.defaultSession.clearStorageData({ origin, storages: ['serviceworkers', 'cachestorage'] }),
    clearAll: () => electronSession.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }),
  });
}

function hostBoundsOf(bounds: Bounds | null): Bounds {
  return {
    x: 0,
    y: 0,
    width: bounds && bounds.width > 0 ? bounds.width : HOST_VIEW_WIDTH,
    height: bounds && bounds.height > 0 ? bounds.height : HOST_VIEW_HEIGHT,
  };
}

/** State for a pending or active download across both engines */
export interface PendingDownload {
  downloadId: string;
  sessionId: string;
  tabId: string;
  filename: string;
  totalBytes: number;
  mimeType: string;
  url: string;
  engine: 'chromium' | 'webview2';
  /** User's chosen save path (for Save As — file is moved from temp after completion) */
  userSavePath?: string;
  /** Action the user chose */
  action?: 'open' | 'save';
  /** If the download completed before the user chose an action, store the temp path here */
  completedPath?: string;
  /** Chromium DownloadItem reference */
  electronItem?: Electron.DownloadItem;
  /** WebView2 session reference for sending pipe commands */
  wv2SessionRef?: WebView2Session;
}

type AutofillConfig = { usernameSelector?: string; passwordSelector?: string; submitSelector?: string; multiStepLogin?: boolean };

/** Maximum number of sub-tabs per session */
const MAX_TABS_PER_SESSION = 12;

const PREVIEW_JPEG_QUALITY = 60;

/**
 * How long website_navigate waits for the page before it answers anyway: less than the agent
 * helper waits for any answer (mcp/src/ipc-client.ts), so a slow page answers as navigated, not
 * as a timed-out request. A page script then waits for the page or refuses (page-document.ts).
 */
export const NAVIGATION_WAIT_MS = 25_000;

export class WebSessionManager implements EndsSessions {
  private sessions = new Map<string, WebSession>();
  private readonly ends = new SessionEnds();
  /** WebView2 sessions — maps sessionId to the ACTIVE tab's WebView2Session.
   *  Updated when switching/closing tabs. All existing code that does
   *  wv2Sessions.get(sessionId) automatically gets the active tab's session. */
  private wv2Sessions = new Map<string, WebView2Session>();
  /** WebView2 sessions a secret was typed into, and those an agent ran a script in (see agentPage). */
  private wv2SecretTyped = new Set<string>();
  private wv2Scripted = new Set<string>();
  /** Agent input that could change text, still on its way to each session's page (agentEditsText). */
  private readonly editsUnderWay = new Map<string, number>();
  /** Per-tab WebView2 sessions — maps tabId to its own WebView2Session.
   *  Each tab in a WebView2 session gets its own helper process. */
  private wv2TabMap = new Map<string, WebView2Session>();
  /** Stored move/resize resync handlers per session, with the window they listen on (for cleanup on close). */
  private wv2ResyncHandlers = new Map<string, { win: BrowserWindow; resync: () => void }>();
  private getMainWindow: () => BrowserWindow | null;
  private readonly host: ViewHost;
  /** The window each Chromium view is in now: the main window when on screen, else the host. */
  private viewParents = new WeakMap<WebContentsView, ViewParent>();
  /** Sessions whose view was on screen when the main window hid; shown again when it shows. */
  private parkedSessions = new Set<string>();

  /** Callback invoked when a tab's first page finishes loading (for auto-autofill). */
  onPageLoaded: ((sessionId: string, entryId: string, tabId: string) => void) | null = null;

  /** Pending/active downloads keyed by downloadId */
  private pendingDownloads = new Map<string, PendingDownload>();
  /** Reverse-lookup: webContents.id → { sessionId, tabId } for matching will-download events */
  private webContentsIdMap = new Map<number, { sessionId: string; tabId: string }>();
  /** Whether the global will-download handler has been registered */
  private downloadHandlerRegistered = false;

  /** userMayAct: false while an agent drives the session, when the user's keys and clicks stop before its pages. */
  constructor(
    getMainWindow: () => BrowserWindow | null,
    host: ViewHost,
    private readonly userMayAct: (sessionId: string) => boolean = () => true,
    private readonly residue: ScriptResidue = appScriptResidue(),
  ) {
    this.getMainWindow = getMainWindow;
    this.host = host;
    // A worker an agent's script registers can take over the origin's open pages at once.
    residue.onHeld((origin) => {
      for (const tab of this.chromiumTabs()) {
        const own = this.frameOrigin(tab);
        if (own === origin || own === undefined) this.holdForScript(tab, origin);
      }
    });
  }

  /** At start: removes what agents' page scripts may have left in sites a run before could not clean. Never rejects. */
  cleanScriptResidue(): Promise<void> {
    return this.residue.cleanLeftOver();
  }

  /**
   * The page in the tab counts as one an agent ran a script in, and holds its origin until it is gone:
   * code the agent left could run in it and leave more, so the origin is cleaned only after it closes.
   * The hold is taken before the origin is held, so a page is never counted twice.
   */
  private holdForScript(tab: WebTab, origin: string | null): void {
    tab.agentScripted = true;
    if (tab.scriptHold !== null || origin === null) return;
    tab.scriptHold = origin;
    this.residue.scripted(origin);
  }

  /**
   * A page loaded while its site was held: code an agent left can reach it only through a service worker
   * (the agent's script can register none while the site is held, see `refusesWorkerScript`), so a page
   * whose load no worker handled is let go. The answer is a fact of the page's own load, so a cleaning
   * that ends meanwhile changes nothing; no answer keeps the hold.
   */
  private async letGoUnlessWorkerServed(tab: WebTab): Promise<void> {
    const page = tab.page;
    const frame = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    if (frame === null) return;
    let served: unknown = true;
    try {
      served = await frame.executeJavaScriptInIsolatedWorld(COPY_GUARD_WORLD, [{ code: SERVED_BY_WORKER_SCRIPT }]);
    } catch (err) {
      console.warn('[web] could not ask a page whether a service worker loaded it', { name: err instanceof Error ? err.name : 'Error' });
    }
    if (served !== false || tab.page !== page || tab.ranAgentScript) return;
    this.releaseScriptHold(tab);
    tab.agentScripted = false;
  }

  /**
   * Whether a request is a service worker script for a site that may hold what an agent's script left:
   * refused, so neither the agent's script nor code it planted can register a worker there, and the
   * site's own worker can't update itself, until the site is cleaned.
   */
  refusesWorkerScript(url: string, headers: Readonly<Record<string, string>>): boolean {
    const asked = Object.entries(headers).some(([name, value]) => name.toLowerCase() === 'service-worker' && value === 'script');
    return asked && this.residue.held(webOrigin(url));
  }

  /**
   * The site the page in the tab belongs to, as the browser keeps its security origin: a `blob:` or
   * `about:blank` page an http(s) page made has that page's origin, which its address does not show.
   * Null for an origin with no storage of its own (an opaque one: a sandboxed page, a `data:` page);
   * undefined when it can't be read, which counts as any site.
   */
  private frameOrigin(tab: WebTab): string | null | undefined {
    try {
      const origin = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents.mainFrame?.origin : undefined;
      if (typeof origin !== 'string') return undefined;
      return origin === 'null' ? null : webOrigin(origin) === origin ? origin : null;
    } catch (err) {
      console.warn('[web] could not read the origin of a page', { name: err instanceof Error ? err.name : 'Error' });
      return undefined;
    }
  }

  /** The page in the tab no longer holds its origin as one an agent's script ran on. */
  private releaseScriptHold(tab: WebTab): void {
    const origin = tab.scriptHold;
    tab.scriptHold = null;
    if (origin !== null) this.residue.pageGone(origin);
  }

  /** Hears every session that ends: it is closed, or its last page closed itself. */
  onSessionEnded(listener: SessionEndedListener): void {
    this.ends.on(listener);
  }

  /** Sends to the main window open now; dropped when there is none. */
  private send(channel: string, payload: unknown): void {
    const mainWindow = this.getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  }

  // ──────────────────────────────────────────────────────────────
  //  Where views live: on screen in the main window, else in the host
  // ──────────────────────────────────────────────────────────────

  private placeView(view: WebContentsView, parent: ViewParent): void {
    const from = this.viewParents.get(view);
    if (from && from !== parent && !from.isDestroyed()) from.contentView.removeChildView(view);
    parent.contentView.addChildView(view);
    this.viewParents.set(view, parent);
  }

  /**
   * Puts the tab's view on screen at its UI bounds. With no main window it goes to the host; while the
   * main window is hidden it waits in the host and comes on screen when the window shows.
   */
  private showView(sessionId: string, tab: WebTab): void {
    if (!tab.view) return;
    const mainWindow = this.getMainWindow();
    if (!mainWindow || !mainWindow.isVisible()) {
      this.parkView(tab);
      if (mainWindow) this.parkedSessions.add(sessionId);
      return;
    }
    this.putOnScreen(tab, mainWindow);
  }

  private putOnScreen(tab: WebTab, mainWindow: ViewParent): void {
    if (!tab.view) return;
    // The app's window draws the certificate warning, and a page on screen would cover it.
    if (tab.certWarning) {
      this.parkView(tab);
      return;
    }
    tab.view.setBounds(tab.bounds ?? { x: 0, y: 0, width: 0, height: 0 });
    this.placeView(tab.view, mainWindow);
  }

  /** Hands the tab's view to the host, keeping its size. */
  private parkView(tab: WebTab): void {
    if (!tab.view) return;
    tab.view.setBounds(hostBoundsOf(tab.bounds));
    this.placeView(tab.view, this.host.window());
  }

  private isOnScreen(tab: WebTab): boolean {
    const mainWindow = this.getMainWindow();
    return !!tab.view && !!mainWindow && this.viewParents.get(tab.view) === mainWindow;
  }

  /** Takes a view out of its window before its page closes. */
  private removeView(view: WebContentsView): void {
    const from = this.viewParents.get(view);
    if (from && !from.isDestroyed()) from.contentView.removeChildView(view);
    this.viewParents.delete(view);
  }

  /**
   * Follows the main window: parked views come back when it shows; when it is destroyed every view
   * stays in the host, since a view in no window cannot be captured reliably. Its 'hide' event is
   * not used: on macOS it also fires when another window covers it.
   */
  watchMainWindow(win: WatchedWindow): void {
    win.on('show', () => this.showParkedViews(win));
    // Where no tray shows, closing minimises the window instead of hiding it.
    win.on('restore', () => this.showParkedViews(win));
    win.on('closed', () => {
      this.parkViewsIn(win, false);
      this.parkedSessions.clear();
    });
  }

  /** The main window is about to hide: its views wait in the host until it shows again. */
  parkViewsOnScreen(win: ViewParent): void {
    this.parkViewsIn(win, true);
  }

  private parkViewsIn(win: ViewParent, remember: boolean): void {
    for (const session of this.sessions.values()) {
      for (const tab of session.tabs) {
        if (!tab.view || this.viewParents.get(tab.view) !== win) continue;
        this.parkView(tab);
        if (remember && tab.id === session.activeTabId) this.parkedSessions.add(session.id);
      }
    }
  }

  /** The main window is on screen again: the views parked when it hid come back. */
  showParkedViews(win: ViewParent): void {
    if (win !== this.getMainWindow()) return;
    for (const sessionId of this.parkedSessions) {
      const tab = this.sessions.get(sessionId)?.getActiveTab();
      if (tab) this.putOnScreen(tab, win);
    }
    this.parkedSessions.clear();
  }

  /** Convert CSS pixel bounds from the renderer to native DIP bounds.
   *  When the main window has a non-1.0 zoom factor, CSS pixels ≠ DIP.
   *  native_DIP = css_pixels × zoomFactor */
  private cssToDip(x: number, y: number, width: number, height: number): { x: number; y: number; width: number; height: number } {
    const mainWindow = this.getMainWindow();
    const zf = mainWindow ? mainWindow.webContents.getZoomFactor() : 1;
    return {
      x: Math.round(x * zf),
      y: Math.round(y * zf),
      width: Math.round(width * zf),
      height: Math.round(height * zf),
    };
  }

  /** Convert content-area-relative DIP bounds to absolute screen coordinates.
   *  Uses getContentBounds() which returns the screen position of the web content
   *  area (below title bar AND native menu bar on Windows). */
  private dipToScreen(dip: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
    const mainWindow = this.getMainWindow();
    if (!mainWindow) return dip;
    const contentBounds = mainWindow.getContentBounds();
    return {
      x: contentBounds.x + dip.x,
      y: contentBounds.y + dip.y,
      width: dip.width,
      height: dip.height,
    };
  }

  // ──────────────────────────────────────────────────────────────
  //  Session lifecycle
  // ──────────────────────────────────────────────────────────────

  /** Create a session (data only, no view yet). */
  createSession(url: string, userAgent?: string, ignoreCertErrors?: boolean, entryId?: string, engine?: WebEngineType): string {
    assertWebPageAddress(url);

    // Resolve engine: per-entry override → global default → 'auto'
    const globalDefault = readSettings().default_web_engine ?? 'auto';
    console.log(`[WebMgr] createSession engine: param=${engine}, globalDefault=${globalDefault}, using=${engine ?? globalDefault}`);
    const resolvedEngine = resolveWebEngine(engine ?? globalDefault);

    const id = randomUUID();
    const session = new WebSession(id, url, userAgent, ignoreCertErrors, entryId, resolvedEngine);
    this.sessions.set(id, session);
    return id;
  }

  /** Create the WebContentsView for an existing session: on screen in the main window, or in the
   *  host when `shown` is false (a session no tab shows). This creates the first tab if none exist. */
  async createWebview(
    sessionId: string,
    x: number,
    y: number,
    width: number,
    height: number,
    { shown = true }: { shown?: boolean } = {},
  ): Promise<void> {
    const session = this.getSession(sessionId);

    // ── WebView2 engine (Windows-only, for M365 SSO) ──
    if (session.engine === 'webview2') {
      if (this.wv2Sessions.has(sessionId)) {
        // Already created — show and update bounds
        const wv2 = this.wv2Sessions.get(sessionId)!;
        wv2.show();
        const dipBounds = this.cssToDip(x, y, width, height);
        wv2.setBounds(dipBounds, this.dipToScreen(dipBounds));
        return;
      }

      const mainWindow = this.getMainWindow();
      if (!mainWindow) throw new Error('Main window not available');

      const hwnd = mainWindow.getNativeWindowHandle();
      const dipBounds = this.cssToDip(x, y, width, height);

      // Create a virtual tab for the initial page
      const virtualTabId = randomUUID();
      const virtualTab = new WebTab(virtualTabId, session.originalUrl);
      session.addTab(virtualTab, true);

      // Spawn the WebView2 helper for this tab
      const wv2 = new WebView2Session(virtualTabId);
      // Register immediately to prevent double-creation from React StrictMode
      this.wv2Sessions.set(sessionId, wv2);
      this.wv2TabMap.set(virtualTabId, wv2);

      // Wire events for this tab
      this.wireWv2TabEvents(sessionId, virtualTab, wv2);

      // Track parent window movement — resync the active tab's wv2 bounds
      const resyncBounds = () => {
        const activeWv2 = this.wv2Sessions.get(sessionId);
        if (activeWv2 && !activeWv2.closed) {
          const rel = activeWv2.relativeBounds;
          activeWv2.setBounds(rel, this.dipToScreen(rel));
        }
      };
      mainWindow.on('move', resyncBounds);
      mainWindow.on('resize', resyncBounds);

      this.wv2ResyncHandlers.set(sessionId, { win: mainWindow, resync: resyncBounds });

      try {
        await wv2.create(hwnd, session.originalUrl, dipBounds, this.dipToScreen(dipBounds));
        session.state = 'connected';
      } catch (err) {
        // Remove from maps on failure
        this.wv2Sessions.delete(sessionId);
        this.wv2TabMap.delete(virtualTabId);
        mainWindow.removeListener('move', resyncBounds);
        mainWindow.removeListener('resize', resyncBounds);
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[WebMgr] WebView2 creation failed: ${message}`);
        session.state = 'error';
        throw err;
      }
      return;
    }

    // ── Chromium engine (existing WebContentsView path) ──
    const activeTab = session.getActiveTab();

    if (activeTab?.view) {
      // Webview already exists (e.g. tab switch remount) — show it and update bounds
      this.updateBounds(sessionId, x, y, width, height);
      if (shown) this.showSession(sessionId);
      return;
    }

    // Create the first tab if none exist
    if (session.tabs.length === 0) {
      const tabId = randomUUID();
      const tab = new WebTab(tabId, session.originalUrl);
      session.addTab(tab, true);
    }

    const tab = session.getActiveTab()!;
    this.initTabView(session, tab, this.cssToDip(x, y, width, height), shown);
    session.state = 'connected';
  }

  /** Close and destroy a session (all tabs). */
  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    // Out of the map before its pages close, so their closing is not taken for the page closing itself.
    this.ends.report(sessionId, session);
    this.sessions.delete(sessionId);

    // Cancel any pending downloads for this session
    this.cancelDownloadsForSession(sessionId);

    // Clean up webContentsIdMap for all Chromium tabs
    for (const tab of session.tabs) {
      if (tab.view && !tab.view.webContents.isDestroyed()) {
        this.webContentsIdMap.delete(tab.view.webContents.id);
      }
    }

    this.parkedSessions.delete(sessionId);

    // WebView2 cleanup — close ALL tab helper processes for this session
    this.wv2SecretTyped.delete(sessionId);
    this.wv2Scripted.delete(sessionId);
    if (this.wv2Sessions.has(sessionId)) {
      this.wv2Sessions.delete(sessionId);
      // Remove move/resize listener from the window it was added to
      const resync = this.wv2ResyncHandlers.get(sessionId);
      if (resync && !resync.win.isDestroyed()) {
        resync.win.removeListener('move', resync.resync);
        resync.win.removeListener('resize', resync.resync);
      }
      this.wv2ResyncHandlers.delete(sessionId);
      for (const tab of session.tabs) {
        const tabWv2 = this.wv2TabMap.get(tab.id);
        if (tabWv2) {
          this.wv2TabMap.delete(tab.id);
          // Hide the native HWND before closing — ensures the popup window
          // is not visible (and not capturing mouse events) while the helper
          // process shuts down. Without this, the HWND can block input on
          // the Electron window until the process fully exits.
          tabWv2.hide();
          tabWv2.close().catch((err) => {
            console.warn(`[WebMgr] WebView2 close error for tab ${tab.id.slice(0, 8)}:`, err);
          });
        }
      }
      return;
    }

    for (const tab of session.tabs) {
      if (tab.view) {
        this.removeView(tab.view);
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      }
    }
  }

  /** Hide a session's active tab webview by handing it to the host. */
  hideSession(sessionId: string): void {
    // WebView2: hide via pipe
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.hide(); return; }

    this.parkedSessions.delete(sessionId);
    const tab = this.sessions.get(sessionId)?.getActiveTab();
    if (tab) this.parkView(tab);
  }

  /** Hide ALL active session views at once (used during tab drag). */
  hideAllSessions(): void {
    for (const [sessionId, session] of this.sessions) {
      // WebView2
      const wv2 = this.wv2Sessions.get(sessionId);
      if (wv2) { wv2.hide(); continue; }

      const tab = session.getActiveTab();
      if (tab) this.parkView(tab);
    }
    this.parkedSessions.clear();
  }

  /** Capture a screenshot of the active tab (without hiding). Returns a JPEG data URL.
   *  Used for screenshot-freeze: the renderer loads this behind the native view,
   *  then hides the native view only after the image is ready. */
  async capturePage(sessionId: string): Promise<string> {
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) {
      const base64 = await wv2.captureScreenshot();
      return `data:image/png;base64,${base64}`;
    }

    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (!tab?.view) {
      throw new Error(`No webview for session ${sessionId}`);
    }

    const image = await capturePageReliably(tab.view.webContents);
    if (image.isEmpty()) {
      throw new Error(`capturePage returned empty image for session ${sessionId}`);
    }
    return `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}`;
  }

  /** A small JPEG of the active tab for a session card, or '' when there is none to show. */
  async capturePreview(sessionId: string, width: number): Promise<string> {
    if (this.wv2Sessions.has(sessionId)) return '';
    const view = this.sessions.get(sessionId)?.getActiveTab()?.view;
    if (!view || view.webContents.isDestroyed()) return '';
    const image = await capturePageReliably(view.webContents);
    if (image.isEmpty()) return '';
    const small = image.getSize().width > width ? image.resize({ width, quality: 'good' }) : image;
    return `data:image/jpeg;base64,${small.toJPEG(PREVIEW_JPEG_QUALITY).toString('base64')}`;
  }

  /** Capture a screenshot of the active tab, then hide it. Returns a data URL. */
  async captureAndHide(sessionId: string): Promise<string> {
    // WebView2: capture then hide
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) {
      const base64 = await wv2.captureScreenshot();
      wv2.hide();
      return `data:image/png;base64,${base64}`;
    }

    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (!tab?.view) {
      throw new Error(`No webview for session ${sessionId}`);
    }

    const image = await capturePageReliably(tab.view.webContents).finally(() => this.hideSession(sessionId));

    // Still hide even if empty — but return empty string so frontend knows
    // there's no usable screenshot
    if (image.isEmpty()) {
      return '';
    }

    return `data:image/png;base64,${image.toPNG().toString('base64')}`;
  }

  /** Show a session's active tab webview in the main window. */
  showSession(sessionId: string): void {
    // WebView2: show via pipe
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.show(); return; }

    const tab = this.sessions.get(sessionId)?.getActiveTab();
    if (!tab?.view || !this.getMainWindow()) return;

    const b = tab.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
    console.debug(`[WebMgr] showSession ${sessionId.slice(0,8)} bounds: ${b.x},${b.y} ${b.width}x${b.height}`);
    this.showView(sessionId, tab);
  }

  /** Update the position and size of a session's active tab webview. */
  updateBounds(
    sessionId: string,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    // WebView2: update bounds via pipe (send screen coordinates)
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) {
      const dipBounds = this.cssToDip(x, y, width, height);
      wv2.setBounds(dipBounds, this.dipToScreen(dipBounds));
      return;
    }

    const session = this.sessions.get(sessionId);
    const tab = session?.getActiveTab();
    if (!tab?.view) return;

    // Convert CSS pixels → native DIP
    const bounds = this.cssToDip(x, y, width, height);

    // Skip if bounds haven't changed
    if (tab.bounds &&
        tab.bounds.x === bounds.x && tab.bounds.y === bounds.y &&
        tab.bounds.width === bounds.width && tab.bounds.height === bounds.height) {
      return;
    }

    // console.debug(`[WebMgr] updateBounds ${sessionId.slice(0,8)}: css(${Math.round(x)},${Math.round(y)} ${Math.round(width)}x${Math.round(height)}) → dip(${bounds.x},${bounds.y} ${bounds.width}x${bounds.height})`);
    tab.bounds = bounds;
    tab.view.setBounds(!this.isOnScreen(tab) ? hostBoundsOf(bounds) : bounds);
  }

  /** Accepts the certificate of the warning the user clicked, if the tab still shows it, and loads the page again. */
  acceptCert(sessionId: string, tabId: string, warningId: string): void {
    const session = this.getSession(sessionId);
    const tab = session.getTab(tabId);
    if (!tab?.certWarning || tab.certWarning.id !== warningId) return;

    if (tab.certWarning.certificate) tab.certExceptions.push(tab.certWarning.certificate);
    tab.certWarning = null;
    this.emitTabListChanged(session);
    if (tab.view && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.loadURL(tab.url);
    }
  }

  /**
   * Navigate the active tab to a new URL.
   *
   * `waitUntil` controls when the returned promise resolves:
   * - `"load"` (default): after the page's `load` event (loadURL resolves).
   * - `"domcontentloaded"`: after the `dom-ready` event.
   * - `"networkidle"`: after `did-stop-loading` plus a brief idle settle.
   *
   * WebView2 sessions resolve when the helper says this navigation ended, whatever the mode. Either
   * way it resolves after NAVIGATION_WAIT_MS at the latest.
   */
  async navigate(
    sessionId: string,
    url: string,
    waitUntil: 'load' | 'domcontentloaded' | 'networkidle' = 'load',
  ): Promise<void> {
    assertWebPageAddress(url);
    this.noteDriver(sessionId);

    // WebView2: until the helper says the navigation finished, page scripts are refused (inShownDocument).
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return wv2.navigateAndWait(url, NAVIGATION_WAIT_MS);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, NAVIGATION_WAIT_MS); });
    try {
      await Promise.race([this.load(sessionId, url, waitUntil), waited]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Loads `url` in the active tab and waits as `waitUntil` says. */
  private async load(sessionId: string, url: string, waitUntil: 'load' | 'domcontentloaded' | 'networkidle'): Promise<void> {
    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (!tab?.view) {
      throw new Error(`No webview for session ${sessionId}`);
    }

    const wc = tab.view.webContents;
    tab.url = url;

    if (waitUntil === 'domcontentloaded') {
      const domReady = new Promise<void>((resolve) => wc.once('dom-ready', () => resolve()));
      wc.loadURL(url).catch(() => { /* navigation interrupted is OK; dom-ready may still fire */ });
      await domReady;
      return;
    }

    if (waitUntil === 'networkidle') {
      await wc.loadURL(url).catch(() => { /* swallow — page may be partly loaded */ });
      await new Promise<void>((resolve) => {
        if (!wc.isLoading()) return resolve();
        wc.once('did-stop-loading', () => resolve());
      });
      await new Promise((r) => setTimeout(r, 500));
      return;
    }

    // 'load' — default
    await wc.loadURL(url).catch(() => { /* navigation may be interrupted by SPAs */ });
  }

  // ──────────────────────────────────────────────────────────────
  //  Tab management
  // ──────────────────────────────────────────────────────────────

  /** Create a new sub-tab within a session. Returns the new tab ID. `opener` is the tab whose page asked for it. */
  createTab(sessionId: string, url?: string, opener?: WebTab): string {
    const session = this.getSession(sessionId);
    if (url !== undefined && !isWebPageAddress(url, { blank: true })) assertWebPageAddress(url);
    const agentDriven = currentCaller() !== null || opener?.agentDriven === true;

    // WebView2: each tab gets its own helper process
    if (this.wv2Sessions.has(sessionId)) {
      if (session.tabs.length >= MAX_TABS_PER_SESSION) {
        this.markDriven(session.getActiveTab(), agentDriven);
        if (url) void this.navigate(sessionId, url);
        return session.getActiveTab()?.id ?? '';
      }

      const mainWindow = this.getMainWindow();
      if (!mainWindow) return session.getActiveTab()?.id ?? '';

      const tabId = randomUUID();
      const tabUrl = url ?? session.originalUrl;
      const tab = new WebTab(tabId, tabUrl);
      tab.agentDriven = agentDriven;

      // Hide old active tab's wv2 popup
      const oldTab = session.getActiveTab();
      const oldWv2 = oldTab ? this.wv2TabMap.get(oldTab.id) : undefined;
      if (oldWv2) oldWv2.hide();

      session.addTab(tab, true);

      // Spawn new WebView2 process for this tab (async, fire-and-forget)
      this.spawnWv2ForTab(sessionId, tab, mainWindow.getNativeWindowHandle()).catch((err) => {
        console.error(`[WebMgr] Failed to create WebView2 tab ${tabId.slice(0, 8)}:`, err);
      });

      this.emitTabListChanged(session);
      return tabId;
    }

    if (session.tabs.length >= MAX_TABS_PER_SESSION) {
      // At limit — navigate active tab instead
      const activeTab = session.getActiveTab();
      this.markDriven(activeTab, agentDriven);
      if (activeTab?.view && url) {
        activeTab.view.webContents.loadURL(url);
        activeTab.url = url;
      }
      return activeTab?.id ?? '';
    }

    const tabId = randomUUID();
    const tabUrl = url ?? 'about:blank';
    const tab = new WebTab(tabId, tabUrl);
    tab.agentDriven = agentDriven;

    // Get bounds from the currently active tab for the new tab
    const activeTab = session.getActiveTab();
    const currentBounds = activeTab?.bounds;
    const shown = !!activeTab && this.isOnScreen(activeTab);

    // The current active tab's view goes to the host
    if (activeTab) this.parkView(activeTab);

    session.addTab(tab, true);

    // Initialize the new tab's view if we have bounds, where the old active tab was
    if (currentBounds) {
      this.initTabView(session, tab, currentBounds, shown);
    }

    // Notify frontend about the updated tab list
    this.emitTabListChanged(session);

    return tabId;
  }

  /** Close a sub-tab. Returns { lastTab: true } if it was the last tab. */
  closeTab(sessionId: string, tabId: string): { lastTab: boolean } {
    const session = this.getSession(sessionId);
    const tab = session.getTab(tabId);
    if (!tab) return { lastTab: false };

    const wasActive = session.activeTabId === tabId;
    const wasShown = this.isOnScreen(tab);
    // Out of the session before its page closes, so that closing is not taken for the page closing itself.
    session.removeTab(tabId);

    // Close WebView2 helper process for this tab (if any)
    const tabWv2 = this.wv2TabMap.get(tabId);
    if (tabWv2) {
      this.wv2TabMap.delete(tabId);
      tabWv2.close().catch(() => {});
    }

    // Destroy the Chromium tab's view (if any)
    if (tab.view) {
      if (!tab.view.webContents.isDestroyed()) {
        this.webContentsIdMap.delete(tab.view.webContents.id);
      }
      this.removeView(tab.view);
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    }

    if (session.tabs.length === 0) {
      return { lastTab: true };
    }

    // If the closed tab was active, the session already picked a new active tab
    // We need to show the new active tab's view
    if (wasActive) {
      const newActive = session.getActiveTab();

      // WebView2: show new active tab's wv2 and update session pointer
      const newWv2 = newActive ? this.wv2TabMap.get(newActive.id) : undefined;
      if (newWv2) {
        this.wv2Sessions.set(sessionId, newWv2);
        newWv2.show();
      } else if (newActive?.view) {
        // Chromium path: the new active tab takes the closed one's place
        if (wasShown) this.showView(sessionId, newActive);
        else this.parkView(newActive);
      }
    }

    // Emit tab list update
    this.emitTabListChanged(session);

    return { lastTab: false };
  }

  /** Switch to a different sub-tab within a session. */
  switchTab(sessionId: string, tabId: string): void {
    const session = this.getSession(sessionId);
    const newTab = session.getTab(tabId);
    if (!newTab || session.activeTabId === tabId) return;

    const currentTab = session.getActiveTab();

    // WebView2: hide old tab's popup, show new tab's popup
    if (this.wv2Sessions.has(sessionId)) {
      if (!this.getMainWindow()) return;
      const oldWv2 = currentTab ? this.wv2TabMap.get(currentTab.id) : undefined;
      const newWv2 = this.wv2TabMap.get(tabId);
      if (oldWv2) oldWv2.hide();
      session.activeTabId = tabId;
      if (newWv2) {
        this.wv2Sessions.set(sessionId, newWv2);
        newWv2.show();
      }
      this.emitNavState(session.id, newTab);
      this.emitTabListChanged(session);
      return;
    }

    // Chromium: the new view takes the current view's place; the current one goes to the host
    const shown = !!currentTab && this.isOnScreen(currentTab);
    if (currentTab) this.parkView(currentTab);

    session.activeTabId = tabId;

    if (newTab.view) {
      if (!newTab.bounds && currentTab?.bounds) {
        newTab.bounds = { ...currentTab.bounds };
      }
      if (shown) this.showView(sessionId, newTab);
      else this.parkView(newTab);
    }

    this.emitNavState(session.id, newTab);
    this.emitTabListChanged(session);
  }

  /** Go back in the active tab's history. */
  goBack(sessionId: string): void {
    this.noteDriver(sessionId);
    // WebView2: native go_back via pipe protocol
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.goBack(); return; }

    const tab = this.getActiveTabOrThrow(sessionId);
    if (tab.view && tab.canGoBack) {
      tab.view.webContents.navigationHistory.goBack();
    }
  }

  /** Go forward in the active tab's history. */
  goForward(sessionId: string): void {
    this.noteDriver(sessionId);
    // WebView2: native go_forward via pipe protocol
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.goForward(); return; }

    const tab = this.getActiveTabOrThrow(sessionId);
    if (tab.view && tab.canGoForward) {
      tab.view.webContents.navigationHistory.goForward();
    }
  }

  /** Reorder a tab within a session. */
  reorderTab(sessionId: string, fromIndex: number, toIndex: number): void {
    const session = this.getSession(sessionId);
    session.reorderTab(fromIndex, toIndex);
    this.emitTabListChanged(session);
  }

  /** Reload the active tab. */
  reload(sessionId: string): void {
    this.noteDriver(sessionId);
    // WebView2: reload via navigate
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.executeScript('location.reload()').catch(() => {}); return; }

    const tab = this.getActiveTabOrThrow(sessionId);
    if (tab.view) {
      tab.view.webContents.reload();
    }
  }

  /** Stop loading the active tab. */
  stopLoading(sessionId: string): void {
    // WebView2: stop via JS
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) { wv2.executeScript('window.stop()').catch(() => {}); return; }

    const tab = this.getActiveTabOrThrow(sessionId);
    if (tab.view) {
      tab.view.webContents.stop();
    }
  }

  /** Get the list of tabs for a session. */
  getTabList(sessionId: string): { tabs: WebTabInfo[]; activeTabId: string | null } {
    const session = this.getSession(sessionId);
    return {
      tabs: session.tabs.map((t) => t.toInfo()),
      activeTabId: session.activeTabId,
    };
  }

  /** Get the original URL for a session (for the Home button). */
  getOriginalUrl(sessionId: string): string {
    return this.getSession(sessionId).originalUrl;
  }

  // ──────────────────────────────────────────────────────────────
  //  Read methods (delegate to active tab)
  // ──────────────────────────────────────────────────────────────

  /** Take a screenshot of the active tab. Returns base64-encoded image + dimensions. */
  async screenshot(
    sessionId: string,
    format: 'png' | 'jpeg' = 'png',
    quality = 85,
    maxWidth?: number,
  ): Promise<{ image: string; imageWidth: number; imageHeight: number }> {
    // WebView2: capture via pipe
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) {
      const base64 = await wv2.captureScreenshot();
      let img = sharp(Buffer.from(base64, 'base64'));
      if (maxWidth && maxWidth > 0) {
        img = img.resize({ width: maxWidth, withoutEnlargement: true });
      }
      let outputBuffer: Buffer;
      if (format === 'jpeg') {
        outputBuffer = await img.jpeg({ quality }).toBuffer();
      } else {
        outputBuffer = await img.png().toBuffer();
      }
      const metadata = await sharp(outputBuffer).metadata();
      return {
        image: outputBuffer.toString('base64'),
        imageWidth: metadata.width ?? 0,
        imageHeight: metadata.height ?? 0,
      };
    }

    const tab = this.getActiveTabOrThrow(sessionId);
    if (!tab.view) throw new Error(`No webview for session ${sessionId}`);

    const nativeImage = await capturePageReliably(tab.view.webContents);
    const pngBuffer = nativeImage.toPNG();

    let img = sharp(pngBuffer);

    if (maxWidth && maxWidth > 0) {
      img = img.resize({ width: maxWidth, withoutEnlargement: true });
    }

    let outputBuffer: Buffer;
    if (format === 'jpeg') {
      outputBuffer = await img.jpeg({ quality }).toBuffer();
    } else {
      outputBuffer = await img.png().toBuffer();
    }

    const metadata = await sharp(outputBuffer).metadata();

    return {
      image: outputBuffer.toString('base64'),
      imageWidth: metadata.width ?? 0,
      imageHeight: metadata.height ?? 0,
    };
  }

  /** Read content from the active tab by executing JavaScript. */
  async readContent(sessionId: string, selector?: string, format?: string): Promise<string> {
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return interaction.webReadContent(wv2.inShownDocument(), undefined, selector, format);
    return this.inPage(this.getActiveTabOrThrow(sessionId), (view) => interaction.webReadContent(undefined, view, selector, format));
  }

  /** Get the current URL of the active tab. */
  getUrl(sessionId: string): string {
    // WebView2: URL tracked via navigation events
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return wv2.currentUrl;

    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (tab?.view && !tab.view.webContents.isDestroyed()) {
      return tab.view.webContents.getURL();
    }
    return session.url;
  }

  /**
   * The address of the frame typed text goes into: the top page's URL when it has focus, else the
   * focused frame's origin; null when nothing has focus. WebView2 types into the top document only.
   */
  getFocusedFrameUrl(sessionId: string): string | null {
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return wv2.currentUrl;
    const contents = this.getSession(sessionId).getActiveTab()?.view?.webContents;
    if (!contents || contents.isDestroyed()) return null;
    const frame = contents.focusedFrame;
    if (!frame || frame.detached) return null;
    return frame.parent === null ? frame.url : frame.origin;
  }

  /** Get the current title of the active tab. */
  getTitle(sessionId: string): string | null {
    // WebView2: title tracked via title events
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return wv2.currentTitle;

    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (tab?.view && !tab.view.webContents.isDestroyed()) {
      return tab.view.webContents.getTitle() || tab.title;
    }
    return session.title;
  }

  /** List all sessions. */
  listSessions(): WebSessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => s.toInfo());
  }

  /** Hand every session view to the host without destroying it.
   *  Used to clean up orphaned views after renderer reloads. */
  hideAll(): void {
    // Hide all WebView2 tab sessions (not just active ones)
    for (const wv2 of this.wv2TabMap.values()) {
      wv2.hide();
    }

    for (const session of this.sessions.values()) {
      for (const tab of session.tabs) {
        if (tab.view) this.parkView(tab);
      }
    }
    this.parkedSessions.clear();
  }

  /** Destroy all sessions (cleanup on app quit). */
  destroyAll(): void {
    for (const sessionId of this.sessions.keys()) {
      this.closeSession(sessionId);
    }
  }

  // ──────────────────────────────────────────────────────────────
  //  Autofill (delegates to web-autofill-handler.ts)
  // ──────────────────────────────────────────────────────────────

  async discoverFields(sessionId: string): Promise<DiscoveryResult> {
    const wv2 = this.wv2Sessions.get(sessionId);
    const tab = wv2 ? undefined : this.getActiveTabOrThrow(sessionId);
    return autofill.discoverFields(wv2, tab, sessionId);
  }

  async clickElement(sessionId: string, selector: string): Promise<boolean> {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return autofill.clickElement(wv2.inShownDocument(), undefined, sessionId, selector);
    const tab = this.getActiveTabOrThrow(sessionId);
    return this.inPage(tab, () => autofill.clickElement(undefined, tab, sessionId, selector));
  }

  /**
   * Fill the active tab with an asset's login; `site` is the address saved on the asset. A page an
   * agent ran a script in could pass the login on, so it is filled only after `confirmScripted`
   * says yes, asked once per page and before anything is typed.
   */
  async executeAutofill(
    sessionId: string, username: string | null, password: string | null,
    config: AutofillConfig, site: string | null,
    confirmScripted: () => Promise<boolean>,
  ): Promise<autofill.AutofillResult> {
    const wv2 = this.wv2Sessions.get(sessionId);
    const active = this.getActiveTabOrThrow(sessionId);
    const page = () => (wv2 ? wv2.currentUrl : this.pageOf(active));
    const scripted = () => (wv2
      ? { key: `${sessionId}#wv2`, scripted: this.wv2Scripted.has(sessionId) }
      : { key: `${active.id}#${active.page}`, scripted: active.agentScripted });
    let allowed: string | null = null;
    let declined = false;
    const userAllows = async (): Promise<boolean> => {
      const before = scripted();
      if (!before.scripted || before.key === allowed) return true;
      if (!(await confirmScripted())) {
        declined = true;
        return false;
      }
      // The page may have changed while the user was asked: the answer was about the page they saw.
      if (scripted().key !== before.key) return userAllows();
      allowed = before.key;
      return true;
    };
    const onSite = () => mayFillLogin({ agentDriven: active.agentDriven, page: page() }, site);
    const mayFill = async () => onSite() && (await userAllows()) && onSite();
    const login = this.loginFill(sessionId, wv2 ? null : active, password);
    const result = await login.settled(() =>
      autofill.executeAutofill(wv2, wv2 ? undefined : active, sessionId, username, password, config, login.marked(mayFill)));
    return declined ? { ...result, phase: 'declined', error: 'The user chose not to fill a page an agent ran a script in' } : result;
  }

  /**
   * Conduit's own fill puts the login into a page an agent may read: once a fill is allowed, the page
   * is marked as holding a secret, in the same turn the fill goes out, so an agent's read of it asks.
   * Once the fill is done, the mark knows where the password went (page-secret.ts): into a password
   * field of a page no agent ran a script in, which Conduit noted, or anywhere else.
   */
  private loginFill(sessionId: string, tab: WebTab | null, password: string | null) {
    const ids: number[] = [];
    return {
      marked: (mayFill: () => boolean | Promise<boolean>) => async (): Promise<boolean> => {
        if (!(await mayFill())) return false;
        const values = password ? [password] : [];
        if (tab === null) this.markAgentPage(sessionId, 'secret', values);
        else ids.push(...this.markTab(sessionId, tab, 'secret', values, 'fill'));
        return true;
      },
      settled: async (fill: () => Promise<autofill.AutofillResult>): Promise<autofill.AutofillResult> => {
        let result: autofill.AutofillResult | null = null;
        try {
          result = await fill();
          return result;
        } finally {
          if (tab !== null) tab.secret.settle(ids, loginFillEnd(result, tab.agentScripted));
        }
      },
    };
  }

  /** Fill one Chromium tab on page load (the one whose page loaded), whether or not it is the active tab. */
  async autofillTab(
    sessionId: string, tabId: string, username: string | null, password: string | null,
    config: AutofillConfig, rule: AutoFillRule,
  ): Promise<autofill.AutofillResult> {
    const tab = this.getSession(sessionId).getTab(tabId);
    if (!tab) return { success: false, phase: 'error', fieldsFilled: [], error: `Tab not found: ${tabId}` };
    // A page an agent ran a script in could pass the login on; the Autofill button asks first.
    const mayFill = async () => (await mayAutoFillLogin(() => ({ agentDriven: tab.agentDriven, page: this.pageOf(tab) }), rule, appLoginPatternMatcher())) && !tab.agentScripted;
    const login = this.loginFill(sessionId, tab, password);
    return login.settled(() => autofill.executeAutofill(undefined, tab, sessionId, username, password, config, login.marked(mayFill)));
  }

  async startSelectorPicker(sessionId: string): Promise<PickerResult | null> {
    const wv2 = this.wv2Sessions.get(sessionId);
    const tab = wv2 ? undefined : this.getSession(sessionId).getActiveTab() ?? undefined;
    return autofill.startSelectorPicker(wv2, tab, sessionId, () => this.cancelSelectorPicker(sessionId));
  }

  async cancelSelectorPicker(sessionId: string): Promise<void> {
    const wv2 = this.wv2Sessions.get(sessionId);
    const tab = wv2 ? undefined : this.sessions.get(sessionId)?.getActiveTab() ?? undefined;
    return autofill.cancelSelectorPicker(wv2, tab);
  }

  // ──────────────────────────────────────────────────────────────
  //  Interaction methods (for MCP tools)
  // ──────────────────────────────────────────────────────────────

  click(sessionId: string, x: number, y: number, button: 'left' | 'right' | 'middle' = 'left', doubleClick = false): void {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    interaction.webClick(wv2, view, x, y, button, doubleClick);
  }

  async typeText(sessionId: string, text: string): Promise<void> {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    // WebView2 types by a page script, which must reach only the page the text was checked for.
    return interaction.webTypeText(wv2?.inShownDocument(), view, text);
  }

  sendKey(sessionId: string, key: string, modifiers: string[] = [], action: 'press' | 'down' | 'up' = 'press'): void {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    interaction.webSendKey(wv2, view, key, modifiers, action);
  }

  mouseMove(sessionId: string, x: number, y: number): void {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    interaction.webMouseMove(wv2, view, x, y);
  }

  mouseDrag(sessionId: string, fromX: number, fromY: number, toX: number, toY: number, button: 'left' | 'right' | 'middle' = 'left'): void {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    interaction.webMouseDrag(wv2, view, fromX, fromY, toX, toY, button);
  }

  mouseScroll(sessionId: string, x: number, y: number, deltaX: number, deltaY: number): void {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const view = wv2 ? undefined : this.getActiveTabOrThrow(sessionId).view ?? undefined;
    interaction.webMouseScroll(wv2, view, x, y, deltaX, deltaY);
  }

  getViewportDimensions(sessionId: string): { width: number; height: number } {
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return wv2.lastBounds;
    const tab = this.getActiveTabOrThrow(sessionId);
    if (!tab.view) throw new Error(`No webview for session ${sessionId}`);
    const bounds = tab.view.getBounds();
    return { width: bounds.width, height: bounds.height };
  }

  /** With `passwordFieldOnly`, fills only a password field, checked in the same script that fills it. */
  async fillInput(sessionId: string, selector: string, value: string, passwordFieldOnly = false): Promise<interaction.FillOutcome> {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    const tab = wv2 ? null : this.getActiveTabOrThrow(sessionId);
    const { outcome, passwordField } = tab === null
      ? await interaction.webFillInput(wv2!.inShownDocument(), undefined, selector, value, passwordFieldOnly)
      : await this.inPage(tab, (view) => interaction.webFillInput(undefined, view, selector, value, passwordFieldOnly));
    // Only the fill the secret typing rule allows unasked goes into a password field of a page no agent ran a script in.
    if (tab !== null) tab.secret.filled(value, outcome !== true ? 'nothing' : passwordFieldOnly && passwordField ? 'password' : 'other');
    return outcome;
  }

  /**
   * The page in the active tab as the secret guard sees it; null when there is none. Read and marked
   * in the same turn the request is handed to the page. A WebView2 session can't tell one page from
   * the next, so a secret typed or a script run in it marks the whole session until it closes.
   */
  agentPage(sessionId: string): AgentPage | null {
    if (this.wv2Sessions.has(sessionId)) {
      const typed = this.wv2SecretTyped.has(sessionId);
      return { key: `${sessionId}#wv2`, checkable: false, scripted: this.wv2Scripted.has(sessionId), secretTyped: typed, secretGiven: typed, secretInAddress: false, anyPageHoldsSecret: this.anyPageHoldsSecret() };
    }
    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (!tab) return null;
    return {
      key: `${tab.id}#${tab.page}`,
      checkable: true,
      scripted: tab.agentScripted,
      secretTyped: tab.secret.held,
      secretGiven: tab.secret.given,
      secretInAddress: session.tabs.some((t) => this.addressTexts(t).some((text) => holdsAnyValue(text, t.secret.maybeInAddress))),
      anyPageHoldsSecret: this.anyPageHoldsSecret(),
    };
  }

  /**
   * The addresses and titles agents can read of the tab. The page's own differ from the tab's when a
   * redirect led to an address that was refused.
   */
  private addressTexts(tab: WebTab): string[] {
    const contents = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    return [tab.url, tab.title ?? '', contents?.getURL() ?? '', contents?.getTitle() ?? ''];
  }

  private anyPageHoldsSecret(): boolean {
    return this.wv2SecretTyped.size > 0 || this.chromiumTabs().some((t) => t.secret.held || t.secret.carried.length > 0);
  }

  private chromiumTabs(): WebTab[] {
    return [...this.sessions.values()].filter((s) => !this.wv2Sessions.has(s.id)).flatMap((s) => s.tabs);
  }

  /**
   * `values`: the secret values typed, for a 'secret' mark; `how`: a fill reported done to the tab
   * (fillInput), or text typed as keys where focus is.
   */
  markAgentPage(sessionId: string, mark: 'scripted' | 'secret', values: readonly string[] = [], how: 'fill' | 'keys' = 'keys'): void {
    if (this.wv2Sessions.has(sessionId)) {
      (mark === 'secret' ? this.wv2SecretTyped : this.wv2Scripted).add(sessionId);
      return;
    }
    const tab = this.getSession(sessionId).getActiveTab();
    if (tab) this.markTab(sessionId, tab, mark, values, how);
  }

  /**
   * On a page an agent reached, a secret mark starts the page's copy guard (copy-guard.ts) before the
   * caller sends the secret: both go to the page in the order they are sent. A mark made while agent
   * input that could change text is on its way to the session lasts until a new document. Returns the
   * ids of the fills marked.
   */
  private markTab(sessionId: string, tab: WebTab, mark: 'scripted' | 'secret', values: readonly string[], how: 'fill' | 'keys' = 'keys'): number[] {
    if (mark === 'scripted') {
      // On file before the script runs, so what it leaves is cleaned even after a crash.
      const origin = this.frameOrigin(tab);
      if (origin === undefined) throw new Error('Conduit could not tell which site the page belongs to');
      tab.ranAgentScript = true;
      this.holdForScript(tab, origin);
      return [];
    }
    const ids = tab.secret.mark(values, how);
    if ((this.editsUnderWay.get(sessionId) ?? 0) > 0) tab.secret.agentEdited();
    return ids;
  }

  /**
   * An agent's input that could change text (page-input.ts) goes to a page of `sessionId` now. Every
   * mark on the session's pages, whichever tab the input lands in, then lasts until a new document; with
   * `underWay`, so does every mark made until the returned stop is called (input that lands over time).
   */
  agentEditsText(sessionId: string, underWay: boolean): () => void {
    for (const tab of this.sessions.get(sessionId)?.tabs ?? []) tab.secret.agentEdited();
    if (!underWay) return () => undefined;
    this.editsUnderWay.set(sessionId, (this.editsUnderWay.get(sessionId) ?? 0) + 1);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      const left = (this.editsUnderWay.get(sessionId) ?? 1) - 1;
      if (left > 0) this.editsUnderWay.set(sessionId, left);
      else this.editsUnderWay.delete(sessionId);
    };
  }

  /**
   * Before an agent's request runs (secret-guard.ts): the page in front of `sessionId` is checked for
   * its typed secrets again and counts as reached by an agent, with its copy guard running, and a typed
   * value of a page an agent reached is taken off the clipboard. A page that does not answer in time
   * keeps its mark and holds the request up no longer (page-secret.ts).
   */
  async beforeAgentRequest(sessionId: string | null): Promise<void> {
    const session = sessionId === null || this.wv2Sessions.has(sessionId) ? undefined : this.sessions.get(sessionId);
    const front = () => session?.getActiveTab() ?? null;
    await front()?.secret.recheck();
    const tried = new Set<WebTab>();
    for (let tab = front(); tab !== null && !tab.secret.ready && !tried.has(tab); tab = front()) {
      if (!(await tab.secret.reach())) tried.add(tab);
    }
    await this.clearTypedFromClipboard();
  }

  /** A clipboard that can't be read is cleared: it may hold the value. */
  private async clearTypedFromClipboard(): Promise<void> {
    const values = this.chromiumTabs().filter((t) => t.secret.limited).flatMap((t) => t.secret.typed);
    if (values.length === 0) return;
    let text: string | null = null;
    try {
      text = await clipboardCall(() => clipboard.readText());
    } catch (err) {
      console.warn('[web] could not read the clipboard to look for a typed secret', { name: err instanceof Error ? err.name : 'Error' });
    }
    if (text !== null && !values.some((v) => text.includes(v))) return;
    clipboard.clear();
    console.log('[web] took a secret typed into a page an agent uses off the clipboard');
  }

  /**
   * Whether the page in `contents` holds a secret typed into it and an agent reached it, so it may not
   * write to the clipboard; false for contents that is no web tab.
   */
  pageHoldsSecret(contents: { readonly id: number } | null): boolean {
    return this.tabOfContents(contents)?.secret.limited === true;
  }

  /** Checks the page in `contents` for its typed secrets again (pageHoldsSecret). Never rejects. */
  recheckPage(contents: { readonly id: number } | null): Promise<void> {
    return this.tabOfContents(contents)?.secret.recheck() ?? Promise.resolve();
  }

  private tabOfContents(contents: { readonly id: number } | null): WebTab | null {
    const at = contents === null ? undefined : this.webContentsIdMap.get(contents.id);
    return at ? this.sessions.get(at.sessionId)?.getTab(at.tabId) ?? null : null;
  }

  async getInteractiveElements(sessionId: string, hide = HIDE_NOTHING): Promise<unknown> {
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return interaction.webGetInteractiveElements(wv2.inShownDocument(), undefined, hide);
    return this.inPage(this.getActiveTabOrThrow(sessionId), (view) => interaction.webGetInteractiveElements(undefined, view, hide));
  }

  async executeJs(sessionId: string, code: string): Promise<unknown> {
    this.noteDriver(sessionId);
    const wv2 = this.wv2Sessions.get(sessionId);
    if (wv2) return interaction.webExecuteJs(wv2.inShownDocument(), undefined, code);
    return this.inPage(this.getActiveTabOrThrow(sessionId), (view) => interaction.webExecuteJs(undefined, view, code));
  }

  /**
   * Runs a page script of a request the secret guard checked in the page it checked, the one in the
   * tab now (page-document.ts); the guard hands the request on in the turn it checks it.
   */
  private inPage<T>(tab: WebTab, run: (view: WebContentsView) => Promise<T>): Promise<T> {
    const view = tab.view;
    if (!view) throw new Error('No webview available');
    return inCheckedDocument(view.webContents, () => tab.page, () => run(view));
  }

  // ──────────────────────────────────────────────────────────────
  //  Private helpers
  // ──────────────────────────────────────────────────────────────

  private getSession(sessionId: string): WebSession {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    return session;
  }

  /** An agent request that sends input or script to the active tab makes it an agent tab. */
  private noteDriver(sessionId: string): void {
    this.markDriven(this.sessions.get(sessionId)?.getActiveTab() ?? null, currentCaller() !== null);
  }

  private markDriven(tab: WebTab | null, driven: boolean): void {
    if (tab && driven) tab.agentDriven = true;
  }

  /** The address of the page loaded in the tab now, after any redirects. */
  private pageOf(tab: WebTab): string | null {
    if (!tab.view || tab.view.webContents.isDestroyed()) return null;
    return tab.view.webContents.getURL();
  }

  private getActiveTabOrThrow(sessionId: string): WebTab {
    const session = this.getSession(sessionId);
    const tab = session.getActiveTab();
    if (!tab) {
      throw new Error(`No active tab for session ${sessionId}`);
    }
    return tab;
  }

  /** A tab's page is gone without being closed here: the tab leaves; with no tab left the session has ended. */
  private pageClosedItself(session: WebSession, tab: WebTab): void {
    if (this.sessions.get(session.id) !== session || !session.getTab(tab.id)) return;
    if (!this.closeTab(session.id, tab.id).lastTab) return;
    session.state = 'disconnected';
    this.send('web:status', { sessionId: session.id, status: 'disconnected', error: PAGE_CLOSED_MESSAGE });
    this.ends.report(session.id, session);
  }

  /** Initialize a tab's WebContentsView at DIP `bounds`: on screen when `shown`, else in the host. */
  private initTabView(session: WebSession, tab: WebTab, bounds: Bounds, shown: boolean): void {
    const view = new WebContentsView({ webPreferences: { sandbox: true, backgroundThrottling: false } });

    // Set user agent if specified
    if (session.userAgent) {
      view.webContents.setUserAgent(session.userAgent);
    }

    this.setupTabEventHandlers(session, tab, view);

    // Register for download event matching
    this.ensureDownloadHandler();
    this.webContentsIdMap.set(view.webContents.id, { sessionId: session.id, tabId: tab.id });

    tab.view = view;
    tab.bounds = { ...bounds };
    if (shown) this.showView(session.id, tab);
    else this.parkView(tab);

    // Load the URL
    view.webContents.loadURL(tab.url);
  }

  /** Wire up events for a WebView2 tab's session (navigation, title, close). */
  private wireWv2TabEvents(
    sessionId: string,
    tab: WebTab,
    wv2: WebView2Session,
  ): void {
    const tabId = tab.id;

    wv2.on('navigation-completed', (data: { url: string; success: boolean; canGoBack: boolean; canGoForward: boolean }) => {
      const session = this.sessions.get(sessionId);
      if (session) session.state = data.success ? 'connected' : 'error';
      tab.url = data.url;
      tab.canGoBack = data.canGoBack;
      tab.canGoForward = data.canGoForward;
      this.send('web:nav-state-changed', {
        sessionId,
        tabId,
        url: data.url,
        isLoading: false,
        canGoBack: data.canGoBack,
        canGoForward: data.canGoForward,
      });
    });

    wv2.on('title-changed', (data: { title: string }) => {
      tab.title = data.title;
      this.send('web:tab-title-changed', {
        sessionId,
        tabId,
        title: data.title,
      });
    });

    wv2.on('new-window', (url: string) => {
      // Open link-clicks that request a new window as a new tab in this session
      if (!isWebPageAddress(url, { blank: true })) return;
      const newTabId = this.createTab(sessionId, url, tab);
      const session = this.sessions.get(sessionId);
      if (session) {
        this.send('web:tab-created', { sessionId, tabId: newTabId, url });
        this.emitTabListChanged(session);
      }
    });

    wv2.on('closed', () => {
      // Closing a tab or session takes its helper out of the map first; one still in it closed itself.
      const closedItself = this.wv2TabMap.get(tabId) === wv2;
      this.wv2TabMap.delete(tabId);
      // If this was the active session pointer, remove it
      if (this.wv2Sessions.get(sessionId) === wv2) {
        this.wv2Sessions.delete(sessionId);
      }
      const session = this.sessions.get(sessionId);
      if (closedItself && session) this.pageClosedItself(session, tab);
    });

    // ── Download events ──
    wv2.on('download-starting', (data: { downloadId: string; url: string; filename: string; totalBytes: number; mimeType: string }) => {
      const filename = path.basename(data.filename) || 'download';

      this.pendingDownloads.set(data.downloadId, {
        downloadId: data.downloadId,
        sessionId,
        tabId,
        filename,
        totalBytes: data.totalBytes,
        mimeType: data.mimeType,
        url: data.url,
        engine: 'webview2',
        wv2SessionRef: wv2,
      });

      this.send('web:download-prompt', {
        downloadId: data.downloadId,
        sessionId,
        tabId,
        filename,
        totalBytes: data.totalBytes,
        mimeType: data.mimeType,
        url: data.url,
      });
    });

    wv2.on('download-progress', (data: { downloadId: string; receivedBytes: number; totalBytes: number }) => {
      this.send('web:download-progress', data);
    });

    wv2.on('download-done', (data: { downloadId: string; state: string; savePath: string }) => {
      const dl = this.pendingDownloads.get(data.downloadId);
      this.send('web:download-done', {
        ...data,
        action: dl?.action,
      });
      this.pendingDownloads.delete(data.downloadId);
    });
  }

  /** Spawn a new WebView2 helper process for an additional tab. */
  private async spawnWv2ForTab(
    sessionId: string,
    tab: WebTab,
    hwnd: Buffer,
  ): Promise<void> {
    const wv2 = new WebView2Session(tab.id);
    this.wv2TabMap.set(tab.id, wv2);
    this.wireWv2TabEvents(sessionId, tab, wv2);

    try {
      // Don't pass initial bounds — the popup starts hidden at 1×1.
      // The frontend will call updateBounds after the tab bar renders,
      // which positions and shows the popup at the correct offset.
      await wv2.create(hwnd, tab.url);

      // Only promote to active session pointer after successful create
      this.wv2Sessions.set(sessionId, wv2);

      // Re-emit tab list now that the pipe is connected. The first
      // emitTabListChanged (in createTab) fires before the pipe is ready,
      // so the frontend's syncBounds message gets silently dropped.
      // This second emit triggers syncBounds again with a live pipe.
      const session = this.sessions.get(sessionId);
      if (session) this.emitTabListChanged(session);
    } catch (err) {
      // Cleanup on failure — don't leave stale entries in the maps
      this.wv2TabMap.delete(tab.id);
      const session = this.sessions.get(sessionId);
      if (session) session.removeTab(tab.id);
      throw err;
    }
  }

  /** Logs the first file refused for its certificate on each page: a page can ask for any number of them. */
  private logRefusedFile(session: WebSession, tab: WebTab, url: string, error: string): void {
    if (tab.refusedFilePage === tab.page) return;
    tab.refusedFilePage = tab.page;
    console.warn(`[web] refused a file for its certificate on a page of session ${session.id}: ${error} (${webOrigin(url)}); more on this page are not logged`);
  }

  /** Set up all event handlers for a tab's WebContentsView. */
  private setupTabEventHandlers(session: WebSession, tab: WebTab, view: WebContentsView): void {
    const sessionId = session.id;
    const tabId = tab.id;
    const webContentsId = view.webContents.id;

    guardUserInput(view.webContents, () => this.userMayAct(sessionId));

    // ── The page closed itself (window.close()) ──
    view.webContents.once('destroyed', () => {
      this.webContentsIdMap.delete(webContentsId);
      this.releaseScriptHold(tab);
      this.pageClosedItself(session, tab);
    });

    // ── Pages stay on the web ──
    view.webContents.on('will-frame-navigate', (event) => {
      if (!mayFrameNavigate(event.url)) event.preventDefault();
    });
    view.webContents.on('will-redirect', (event) => {
      if (!mayFrameNavigate(event.url)) event.preventDefault();
    });

    // ── Certificate errors ──
    view.webContents.on('certificate-error', (event, url, error, certificate, callback, isMainFrame) => {
      event.preventDefault();
      // Answer on a later turn (microtasks are too early): Electron 45 fires this event again on app, and answering now frees the URL it reads.
      const answer = (trusted: boolean) => {
        setImmediate(callback, trusted);
      };
      if (session.ignoreCertErrors || acceptedCertificate(tab.certExceptions, url, certificate.fingerprint)) {
        answer(true);
        return;
      }
      answer(false);
      if (!isMainFrame) {
        this.logRefusedFile(session, tab, url, error);
        return;
      }
      const refused = certExceptionFor(url, certificate.fingerprint);
      if (sameCertificate(tab.certWarning?.certificate ?? null, refused)) return;

      console.warn(`[web] cert error for session ${sessionId}: ${error} (${url})`);
      tab.certWarning = {
        id: randomUUID(),
        url,
        error,
        issuer: certificate.issuerName,
        subject: certificate.subjectName,
        certificate: refused,
      };
      this.parkView(tab);
      this.emitTabListChanged(session);
    });

    // ── Load failures ──
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      if (failedOnShownCertificate(tab.certWarning?.certificate ?? null, validatedURL, errorCode)) return;
      console.warn(`[WebMgr] Load failed for session ${sessionId}: ${errorDescription} (code ${errorCode}, url: ${validatedURL})`);
      session.state = 'error';
      this.send('web:status', {
        sessionId,
        status: 'disconnected',
        error: errorDescription || `Page load failed (error ${errorCode})`,
      });
    });

    // ── Navigation state tracking ──
    view.webContents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame) return;
      if (!details.isSameDocument) {
        tab.secret.leaving();
        tab.loadStart = this.residue.mark;
      }
      tab.isLoading = true;
      tab.url = details.url;
      this.emitNavState(sessionId, tab);
    });

    const historySpot = () => ({ index: view.webContents.navigationHistory.getActiveIndex(), length: view.webContents.navigationHistory.length() });
    view.webContents.on('did-navigate', (_event, url) => {
      // A new document: nothing of the last page's scripts is left (Electron keeps no back-forward cache).
      // The browser may put field values back into one the tab returns to (page-secret.ts).
      const spot = historySpot();
      const newEntry = newHistoryEntry(tab.historySpot, spot);
      tab.historySpot = spot;
      tab.page += 1;
      this.releaseScriptHold(tab);
      // A page loaded while its site may hold what an agent's script left counts as one an agent ran a script in.
      tab.agentScripted = false;
      tab.ranAgentScript = false;
      const origin = this.frameOrigin(tab);
      if (origin === undefined) tab.agentScripted = true;
      else if (this.residue.heldSince(origin, tab.loadStart)) {
        this.holdForScript(tab, origin);
        void this.letGoUnlessWorkerServed(tab);
      }
      tab.secret.navigated(newEntry);
      tab.url = url;
      tab.isLoading = false;
      tab.canGoBack = view.webContents.navigationHistory.canGoBack();
      tab.canGoForward = view.webContents.navigationHistory.canGoForward();
      const warned = tab.certWarning !== null;
      tab.certWarning = null;
      this.emitNavState(sessionId, tab);
      if (warned) this.emitTabListChanged(session);
    });

    view.webContents.on('did-frame-navigate', (_event, _url, _code, _status, isMainFrame) => {
      if (!isMainFrame) tab.historySpot = historySpot();
    });

    view.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      tab.historySpot = historySpot();
      // A single-page app changed its route: a login form it took away may no longer hold the secret.
      void tab.secret.recheck();
      if (isMainFrame) tab.url = url;
      tab.canGoBack = view.webContents.navigationHistory.canGoBack();
      tab.canGoForward = view.webContents.navigationHistory.canGoForward();
      this.emitNavState(sessionId, tab);
    });

    view.webContents.on('did-stop-loading', () => {
      tab.secret.loaded();
      tab.isLoading = false;
      tab.canGoBack = view.webContents.navigationHistory.canGoBack();
      tab.canGoForward = view.webContents.navigationHistory.canGoForward();
      this.emitNavState(sessionId, tab);
    });

    // ── Title changes ──
    view.webContents.on('page-title-updated', (_event, title) => {
      tab.title = title;
      this.send('web:tab-title-changed', {
        sessionId,
        tabId,
        title,
      });
    });

    // ── Favicon changes ──
    view.webContents.on('page-favicon-updated', (_event, favicons) => {
      const favicon = favicons[0] ?? null;
      if (favicon === tab.favicon) return;
      tab.favicon = favicon;
      const image = favicon ? faviconDataUrl(favicon, (url, init) => view.webContents.session.fetch(url, init)) : Promise.resolve(null);
      void image.then((faviconImage) => {
        if (tab.favicon !== favicon) return;
        tab.faviconImage = faviconImage;
        this.send('web:tab-favicon-changed', { sessionId, tabId, favicon, faviconImage });
      });
    });

    // ── Auto-autofill on first page load ──
    view.webContents.on('did-finish-load', () => {
      // The webPreferences flag alone leaves a view in a never-shown window throttled and uncapturable.
      view.webContents.setBackgroundThrottling(false);
      // The browser's error page of a refused load ends here too; the login waits for the site's own page.
      if (tab.certWarning) return;
      if (session.entryId && !tab.autoAutofilled && this.onPageLoaded) {
        tab.autoAutofilled = true;
        this.onPageLoaded(sessionId, session.entryId, tab.id);
      }
    });

    // ── Handle window.open / target="_blank" → new sub-tab ──
    view.webContents.setWindowOpenHandler(({ url, disposition }) => {
      if (['foreground-tab', 'background-tab', 'new-window'].includes(disposition) && isWebPageAddress(url, { blank: true })) {
        const newTabId = this.createTab(sessionId, url, tab);
        this.send('web:tab-created', {
          sessionId,
          tabId: newTabId,
          url,
        });
        this.emitTabListChanged(session);
      }
      return { action: 'deny' };
    });
  }

  /** Emit navigation state update for a tab. */
  private emitNavState(sessionId: string, tab: WebTab): void {
    this.send('web:nav-state-changed', {
      sessionId,
      tabId: tab.id,
      url: tab.url,
      isLoading: tab.isLoading,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
    });
  }

  /** Emit the full tab list for a session (after tab create/close). */
  private emitTabListChanged(session: WebSession): void {
    this.send('web:tab-list-changed', {
      sessionId: session.id,
      tabs: session.tabs.map((t) => t.toInfo()),
      activeTabId: session.activeTabId,
    });
  }

  // ──────────────────────────────────────────────────────────────
  //  Download handling
  // ──────────────────────────────────────────────────────────────

  /** Register the global will-download handler on Electron's default session (once). */
  private ensureDownloadHandler(): void {
    if (this.downloadHandlerRegistered) return;
    this.downloadHandlerRegistered = true;

    electronSession.defaultSession.on('will-download', (_event, item, webContents) => {
      const tabInfo = this.webContentsIdMap.get(webContents.id);
      if (!tabInfo) return; // Not from one of our managed web session tabs

      // Deduplicate: if there's already a pending download for this tab with the
      // same URL (e.g. from an HTTP redirect creating a second will-download),
      // cancel the old one silently and use the new DownloadItem.
      const itemUrl = item.getURL();
      for (const [existingId, dl] of this.pendingDownloads) {
        if (dl.sessionId === tabInfo.sessionId && dl.tabId === tabInfo.tabId && dl.url === itemUrl) {
          if (dl.electronItem) dl.electronItem.cancel();
          this.pendingDownloads.delete(existingId);
          break;
        }
      }

      this.handleChromiumDownload(item, tabInfo.sessionId, tabInfo.tabId);
    });
  }

  /** Handle a Chromium download: pause it and prompt the user via toast. */
  private handleChromiumDownload(
    item: Electron.DownloadItem,
    sessionId: string,
    tabId: string,
  ): void {
    const downloadId = randomUUID();
    const filename = item.getFilename();
    const totalBytes = item.getTotalBytes();
    const mimeType = item.getMimeType();
    const url = item.getURL();

    // Set save path to temp to prevent Electron's native save dialog
    const tempPath = path.join(app.getPath('temp'), `conduit-dl-${downloadId}-${filename}`);
    item.setSavePath(tempPath);

    // Pause immediately — download won't progress until user decides
    item.pause();

    const pending: PendingDownload = {
      downloadId, sessionId, tabId, filename, totalBytes, mimeType, url,
      engine: 'chromium',
      electronItem: item,
    };
    this.pendingDownloads.set(downloadId, pending);

    // Prompt the renderer
    this.send('web:download-prompt', {
      downloadId, sessionId, tabId, filename, totalBytes, mimeType, url,
    });

    // Wire progress updates (fire when resumed)
    item.on('updated', (_event, state) => {
      if (state === 'progressing') {
        this.send('web:download-progress', {
          downloadId,
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
        });
      }
    });

    // Wire completion
    item.on('done', (_event, state) => {
      const dl = this.pendingDownloads.get(downloadId);

      // If download completed before the user chose an action (small files),
      // stash the completed path and wait — don't send the done event yet.
      if (state === 'completed' && dl && !dl.action) {
        dl.completedPath = tempPath;
        return;
      }

      this.pendingDownloads.delete(downloadId);

      if (state === 'completed' && dl?.action === 'open') {
        // Open action: open with default app, then notify frontend
        openDownloadedFile(tempPath, shell).catch((err: unknown) => {
          console.error(`[WebMgr] Failed to open file: ${err instanceof Error ? err.message : String(err)}`);
        });
        this.send('web:download-done', {
          downloadId, state: 'completed', savePath: tempPath, action: 'open',
        });
      } else if (state === 'completed' && dl?.userSavePath) {
        // Save As action: move from temp to user-chosen path
        try {
          fs.renameSync(tempPath, dl.userSavePath);
        } catch {
          try {
            fs.copyFileSync(tempPath, dl.userSavePath);
            fs.unlinkSync(tempPath);
          } catch (moveErr) {
            console.error(`[WebMgr] Failed to move download to ${dl.userSavePath}:`, moveErr);
          }
        }
        this.send('web:download-done', {
          downloadId, state: 'completed', savePath: dl.userSavePath, action: 'save',
        });
      } else {
        if (state !== 'completed') {
          try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
        }
        this.send('web:download-done', {
          downloadId, state, action: dl?.action,
        });
      }
    });
  }

  /** Get a pending download's info (used by IPC handlers). */
  getPendingDownload(downloadId: string): PendingDownload | undefined {
    return this.pendingDownloads.get(downloadId);
  }

  /** Cancel a pending or active download. */
  cancelDownload(downloadId: string): void {
    const pending = this.pendingDownloads.get(downloadId);
    if (!pending) return;

    // Clean up temp file if download already completed
    if (pending.completedPath) {
      try { fs.unlinkSync(pending.completedPath); } catch { /* ignore */ }
    } else if (pending.engine === 'chromium' && pending.electronItem) {
      pending.electronItem.cancel();
    } else if (pending.engine === 'webview2' && pending.wv2SessionRef) {
      pending.wv2SessionRef.respondToDownload(downloadId, 'cancel');
    }

    this.pendingDownloads.delete(downloadId);
  }

  /** Resume a paused download for the "Open" action (temp path already set). */
  resumeDownloadForOpen(downloadId: string): void {
    const pending = this.pendingDownloads.get(downloadId);
    if (!pending) return;

    pending.action = 'open';

    // If the file already completed (small file), open it immediately
    if (pending.completedPath) {
      this.pendingDownloads.delete(downloadId);
      openDownloadedFile(pending.completedPath, shell).catch((err: unknown) => {
        console.error(`[WebMgr] Failed to open file: ${err instanceof Error ? err.message : String(err)}`);
      });
      this.send('web:download-done', {
        downloadId, state: 'completed', savePath: pending.completedPath, action: 'open',
      });
      return;
    }

    if (pending.engine === 'chromium' && pending.electronItem) {
      pending.electronItem.resume();
    } else if (pending.engine === 'webview2' && pending.wv2SessionRef) {
      const tempPath = path.join(app.getPath('temp'), `conduit-dl-${downloadId}-${pending.filename}`);
      pending.wv2SessionRef.respondToDownload(downloadId, 'open', tempPath);
    }
  }

  /** Resume a download for the "Save As" action. For Chromium, file is moved from temp on completion. */
  resumeDownloadForSave(downloadId: string, savePath: string): void {
    const pending = this.pendingDownloads.get(downloadId);
    if (!pending) return;

    pending.action = 'save';
    pending.userSavePath = savePath;

    // If the file already completed (small file), move it immediately
    if (pending.completedPath) {
      this.pendingDownloads.delete(downloadId);
      try {
        fs.renameSync(pending.completedPath, savePath);
      } catch {
        try {
          fs.copyFileSync(pending.completedPath, savePath);
          fs.unlinkSync(pending.completedPath);
        } catch (moveErr) {
          console.error(`[WebMgr] Failed to move download to ${savePath}:`, moveErr);
        }
      }
      this.send('web:download-done', {
        downloadId, state: 'completed', savePath, action: 'save',
      });
      return;
    }

    if (pending.engine === 'chromium' && pending.electronItem) {
      pending.electronItem.resume();
    } else if (pending.engine === 'webview2' && pending.wv2SessionRef) {
      pending.wv2SessionRef.respondToDownload(downloadId, 'save', savePath);
    }
  }

  /** Cancel all pending downloads for a session (called on session close). */
  private cancelDownloadsForSession(sessionId: string): void {
    for (const [id, dl] of this.pendingDownloads) {
      if (dl.sessionId === sessionId) {
        if (dl.engine === 'chromium' && dl.electronItem) {
          dl.electronItem.cancel();
        }
        this.pendingDownloads.delete(id);
      }
    }
  }
}
