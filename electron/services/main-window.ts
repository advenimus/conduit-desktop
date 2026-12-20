/**
 * The one reference to the app's main window. Every part of the main process that needs "the
 * window" reads it here, so a second long-lived window (picker, overlay, a session host) is never
 * mistaken for it, and a recreated window replaces it everywhere at once.
 */

export interface MainWindowLike {
  isDestroyed(): boolean;
  on(event: 'closed', listener: () => void): unknown;
}

export interface SurfaceableWindow extends MainWindowLike {
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

export class MainWindowRef<W extends MainWindowLike> {
  private win: W | null = null;

  set(win: W): void {
    this.win = win;
    win.on('closed', () => {
      if (this.win === win) this.win = null;
    });
  }

  get(): W | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }
}

/** Brings the main window forward, or opens a new one and makes it the main window. */
export function surfaceMainWindow<W extends SurfaceableWindow>(ref: MainWindowRef<W>, open: () => W): W {
  const win = ref.get();
  if (win === null) {
    const fresh = open();
    ref.set(fresh);
    return fresh;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}
