/**
 * Web tab state tracking.
 *
 * A WebTab represents a single page/view within a web session.
 * Each session can have multiple tabs (sub-tabs), similar to
 * a browser's tab model within a single Conduit session.
 */

import { WebContentsView } from 'electron';
import type { CertException } from './cert-exceptions.js';
import { PageSecret, type HistorySpot } from './page-secret.js';

/** What the screen shows of a certificate the user is asked about. */
export interface CertWarningInfo {
  /** Names this one warning, so going on past it can't accept one that took its place. */
  id: string;
  url: string;
  error: string;
  issuer: string;
  subject: string;
}

export interface HeldCertWarning extends CertWarningInfo {
  /** Accepted if the user proceeds; never sent to the window. */
  certificate: CertException | null;
}

export interface WebTabInfo {
  id: string;
  url: string;
  title: string | null;
  favicon: string | null;
  /** The favicon as a data: URL, for the app's tab bar. */
  faviconImage: string | null;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isSecure: boolean;
  /** The certificate warning up in the tab, or null. */
  certWarning: CertWarningInfo | null;
}

export class WebTab {
  readonly id: string;
  url: string;
  title: string | null = null;
  favicon: string | null = null;
  faviconImage: string | null = null;
  isLoading = false;
  canGoBack = false;
  canGoForward = false;

  /** The Electron WebContentsView, created when the tab is initialized */
  view: WebContentsView | null = null;

  /** Stored bounds for hide/show restore */
  bounds: { x: number; y: number; width: number; height: number } | null = null;

  /** Certificates the user accepted on a warning, each for the host it was shown for. */
  certExceptions: CertException[] = [];

  /** The certificate warning up in the tab, instead of its page. */
  certWarning: HeldCertWarning | null = null;

  /** The page (see `page`) a file was last refused on for its certificate. */
  refusedFilePage: number | null = null;

  /** Whether auto-autofill has already been triggered for this tab */
  autoAutofilled = false;

  /** An agent opened this tab, sent it input or script, or it is a popup of such a tab. */
  agentDriven = false;

  /** Whether the selector picker is currently active in this tab */
  pickerActive = false;

  /** Counts the pages loaded in the tab; the marks below are about the page loaded now. */
  page = 0;

  /** The tab's place in its history after the last document or route it loaded; null before the first. */
  historySpot: HistorySpot | null = null;

  /**
   * An agent ran a script in the page, or the page loaded while its site may hold what an agent's
   * script left there (script-residue.ts): it could pass on whatever is typed into it.
   */
  agentScripted = false;

  /** An agent ran a script in the page loaded now (agentScripted may also come from its site). */
  ranAgentScript = false;

  /** The origin the page in the tab ran an agent's script on, held until the page is gone (script-residue.ts). */
  scriptHold: string | null = null;

  /** ScriptResidue's mark when the tab last started to load a document. */
  loadStart = 0;

  /** The secrets typed into the page loaded now, and the one before it. */
  readonly secret = new PageSecret(() => (this.view && !this.view.webContents.isDestroyed() ? this.view.webContents : null));

  constructor(id: string, url: string) {
    this.id = id;
    this.url = url;
  }

  private certWarningInfo(): CertWarningInfo | null {
    if (!this.certWarning) return null;
    const { id, url, error, issuer, subject } = this.certWarning;
    return { id, url, error, issuer, subject };
  }

  toInfo(): WebTabInfo {
    return {
      id: this.id,
      url: this.url,
      title: this.title,
      favicon: this.favicon,
      faviconImage: this.faviconImage,
      isLoading: this.isLoading,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      isSecure: this.url.startsWith('https://') || this.url.startsWith('https:'),
      certWarning: this.certWarningInfo(),
    };
  }
}
