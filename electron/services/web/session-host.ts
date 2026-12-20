/**
 * The hidden session host: a window that is never shown and holds every web view that is not on
 * screen, so web sessions keep running, take input and can be screenshotted with no visible window.
 * It is not the main window and must never be used as one.
 */

export interface HostWindowLike {
  isDestroyed(): boolean;
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown;
  readonly webContents: {
    on(event: 'did-finish-load', listener: () => void): unknown;
    setBackgroundThrottling(allowed: boolean): void;
  };
}

export class SessionHost<W extends HostWindowLike = HostWindowLike> {
  private win: W | null = null;

  constructor(
    private readonly create: () => W,
    private readonly isQuitting: () => boolean,
  ) {}

  /** The host window, made on first use. */
  window(): W {
    const current = this.existing();
    if (current) return current;
    const win = this.create();
    // The webPreferences flag alone leaves a never-shown window throttled; only the runtime call after load lifts it.
    win.webContents.on('did-finish-load', () => win.webContents.setBackgroundThrottling(false));
    win.on('close', (event) => {
      if (!this.isQuitting()) event.preventDefault();
    });
    this.win = win;
    return win;
  }

  existing(): W | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }
}
