export interface WebglRenderer {
  onContextLoss(listener: () => void): { dispose(): void };
  /** Gives the context back to the browser; the renderer stays on the terminal and draws nothing. */
  dropContext(): void;
  /** Hands the terminal back to xterm's DOM renderer. */
  dispose(): void;
}

export interface TerminalDisplayDeps {
  isShown: () => boolean;
  /** Attaches the terminal to its box; text written before this is kept. */
  open: () => void;
  /** Takes the opened terminal out of its box, which stays where it is. */
  park: () => void;
  unpark: () => void;
  fit: () => void;
  /** Starts drawing the terminal with WebGL; throws when the machine cannot. */
  startWebgl: () => WebglRenderer;
  budget: WebglBudget;
}

/** True when the element takes up room on screen (attached, and not inside a display: none tab). */
export function isElementShown(element: HTMLElement): boolean {
  return element.isConnected && element.getClientRects().length > 0;
}

interface WebglHolder {
  isShown(): boolean;
  dropWebglContext(): void;
}

/**
 * The WebGL contexts terminals may hold at once. The browser allows only about 16 per page and
 * takes the oldest away past that, so terminals stay well under it: a hidden terminal shown
 * longest ago gives its context up first. Terminals on screen always keep theirs.
 */
export class WebglBudget {
  // Least recently shown first.
  private holders: WebglHolder[] = [];

  constructor(private readonly max: number) {}

  claim(holder: WebglHolder): void {
    this.holders = [...this.holders.filter((h) => h !== holder), holder];
    while (this.holders.length > this.max) {
      const oldest = this.holders.find((h) => h !== holder && !h.isShown());
      if (!oldest) return;
      oldest.dropWebglContext();
    }
  }

  release(holder: WebglHolder): void {
    this.holders = this.holders.filter((h) => h !== holder);
  }
}

/**
 * How one terminal is drawn and sized: with WebGL while the budget allows, otherwise with xterm's
 * DOM renderer. A hidden box has no size, so a hidden terminal is never fitted, which would shrink
 * the shell behind it, and it is attached to the page only once its box is first shown: xterm's DOM
 * renderer measures every cell it draws, and never remembers a width of 0. It still draws while
 * hidden, so a hidden terminal without WebGL is parked outside the page, where measuring is free.
 */
export class TerminalDisplay implements WebglHolder {
  private webgl: WebglRenderer | null = null;
  // The renderer has no context anymore and is replaced once the terminal is shown.
  private webglStale = false;
  // Set after a lost context or a failed start, so a terminal on screen does not churn contexts;
  // cleared each time the terminal comes on screen.
  private webglBlocked = false;
  private wasShown = false;
  private opened = false;
  private parked = false;
  private closed = false;

  constructor(private readonly deps: TerminalDisplayDeps) {}

  /** Call when the terminal's box may have changed size or been shown or hidden. */
  refresh(): void {
    if (this.isShown()) this.open();
    this.showOrHide();
    if (this.isShown()) this.deps.fit();
  }

  /** Call as soon as the box is shown or hidden. Its size may still settle, so only `refresh` fits the terminal. */
  showOrHide(): void {
    const shown = this.isShown();
    if (shown && !this.wasShown) this.webglBlocked = false;
    this.wasShown = shown;
    if (!shown) {
      this.park();
      return;
    }
    if (!this.opened) return;
    this.unpark();
    this.startWebgl();
  }

  fit(): void {
    if (!this.isShown()) return;
    this.unpark();
    this.deps.fit();
  }

  isShown(): boolean {
    return !this.closed && this.deps.isShown();
  }

  dispose(): void {
    this.closed = true;
    this.stopWebgl();
  }

  /** For a hidden terminal: disposing the renderer now would put the DOM renderer to work on a box with no size. */
  dropWebglContext(): void {
    this.webglStale = true;
    this.deps.budget.release(this);
    this.webgl?.dropContext();
  }

  private stopWebgl(): void {
    const webgl = this.webgl;
    this.webgl = null;
    this.webglStale = false;
    this.deps.budget.release(this);
    webgl?.dispose();
  }

  private open(): void {
    if (this.opened) return;
    this.opened = true;
    this.deps.open();
  }

  private park(): void {
    if (!this.opened || this.webgl || this.parked) return;
    this.parked = true;
    this.deps.park();
  }

  private unpark(): void {
    if (!this.parked) return;
    this.parked = false;
    this.deps.unpark();
  }

  private startWebgl(): void {
    if (this.webglStale) this.stopWebgl();
    if (this.webgl) {
      this.deps.budget.claim(this);
      return;
    }
    if (this.webglBlocked) return;
    let webgl: WebglRenderer;
    try {
      webgl = this.deps.startWebgl();
    } catch (err) {
      this.webglBlocked = true;
      console.warn("[terminal] WebGL renderer unavailable, drawing with the DOM renderer:", err);
      return;
    }
    webgl.onContextLoss(() => {
      if (this.webgl !== webgl || this.webglStale) return;
      if (!this.isShown()) {
        this.dropWebglContext();
        return;
      }
      this.stopWebgl();
      this.webglBlocked = true;
    });
    this.webgl = webgl;
    this.deps.budget.claim(this);
  }
}
