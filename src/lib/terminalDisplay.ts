export interface WebglRenderer {
  onContextLoss(listener: () => void): { dispose(): void };
  dispose(): void;
}

export interface TerminalDisplayDeps {
  isShown: () => boolean;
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
  releaseWebgl(): void;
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
      oldest.releaseWebgl();
    }
  }

  release(holder: WebglHolder): void {
    this.holders = this.holders.filter((h) => h !== holder);
  }
}

/**
 * How one terminal is drawn and sized: with WebGL while the budget allows, otherwise with xterm's
 * DOM renderer. A hidden terminal is never fitted: its box has no size, and fitting it would
 * shrink the shell behind it.
 */
export class TerminalDisplay implements WebglHolder {
  private webgl: WebglRenderer | null = null;
  // Set after a lost context or a failed start, so a terminal on screen does not churn contexts;
  // cleared each time the terminal comes on screen.
  private webglBlocked = false;
  private wasShown = false;
  private closed = false;

  constructor(private readonly deps: TerminalDisplayDeps) {}

  /** Call when the terminal's box may have changed size or been shown or hidden. */
  refresh(): void {
    const shown = this.isShown();
    if (shown && !this.wasShown) this.webglBlocked = false;
    this.wasShown = shown;
    if (!shown) return;
    this.startWebgl();
    this.deps.fit();
  }

  fit(): void {
    if (this.isShown()) this.deps.fit();
  }

  isShown(): boolean {
    return !this.closed && this.deps.isShown();
  }

  dispose(): void {
    this.closed = true;
    this.releaseWebgl();
  }

  releaseWebgl(): void {
    const webgl = this.webgl;
    this.webgl = null;
    this.deps.budget.release(this);
    webgl?.dispose();
  }

  private startWebgl(): void {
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
      if (this.webgl !== webgl) return;
      this.releaseWebgl();
      this.webglBlocked = true;
    });
    this.webgl = webgl;
    this.deps.budget.claim(this);
  }
}
