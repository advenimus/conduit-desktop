/**
 * Web tab state tracking.
 *
 * A WebTab represents a single page/view within a web session.
 * Each session can have multiple tabs (sub-tabs), similar to
 * a browser's tab model within a single Conduit session.
 */

import { WebContentsView } from 'electron';
import type { CertException } from './cert-exceptions.js';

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

  /** The certificate the last warning showed, accepted if the user proceeds. */
  certShown: CertException | null = null;

  /** Whether a cert error notification has already been sent for this tab */
  certErrorNotified = false;

  /** Whether auto-autofill has already been triggered for this tab */
  autoAutofilled = false;

  /** An agent opened this tab, sent it input or script, or it is a popup of such a tab. */
  agentDriven = false;

  /** Whether the selector picker is currently active in this tab */
  pickerActive = false;

  /** Counts the pages loaded in the tab; the marks below are about the page loaded now. */
  page = 0;

  /** An agent ran a script in the page: it could pass on whatever is typed into it. */
  agentScripted = false;

  /** A secret was typed into the page: what an agent reads of it could show the secret. */
  secretTyped = false;

  /** The values typed into the page, kept only in the main process and only until the next page after it. */
  typedValues: string[] = [];

  /**
   * The values typed into the page before this one, kept for one page: a form sent with GET carries
   * them into the next address.
   */
  carriedValues: string[] = [];

  constructor(id: string, url: string) {
    this.id = id;
    this.url = url;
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
    };
  }
}
