/**
 * When a remote desktop's picture goes to the window. A picture nobody can see is not sent but
 * remembered as missed, so the tab gets the whole current one when it is seen again, or a session
 * card brings it before that. RDP and VNC sessions share these rules.
 */

/** The window's own word on whether it shows. */
export interface ShowableWindow {
  isVisible(): boolean;
  isMinimized(): boolean;
}

export interface WindowEvents {
  on(event: 'show', listener: () => void): unknown;
  on(event: 'restore', listener: () => void): unknown;
}

/** Each session catches its tab up when the window shows again. */
export function followWindow(win: WindowEvents, sessions: () => Iterable<{ windowShown(): void }>): void {
  const catchUp = () => {
    for (const session of sessions()) session.windowShown();
  };
  win.on('show', catchUp);
  win.on('restore', catchUp);
}

export class PictureDelivery {
  /** Until the tab says it is out of sight, it counts as seen. */
  private tabOnScreen = true;
  /** The tab's canvas does not hold the current picture. */
  private missed = false;

  /** sendWhole: sends the whole current picture; false when there is none to send. */
  constructor(private readonly getWindow: () => ShowableWindow | null, private readonly sendWhole: () => boolean) {}

  /** The screen changed; `send` sends just the change, which is enough only for a tab that missed none. */
  change(send: () => void): void {
    if (!this.isSeen()) this.missed = true;
    else if (this.missed) this.deliver();
    else send();
  }

  setTabOnScreen(onScreen: boolean): void {
    this.tabOnScreen = onScreen;
    if (onScreen) this.fillEmptyCanvas();
  }

  /** The tab's canvas is empty, so it needs the whole picture even if the screen never changes. */
  fillEmptyCanvas(): void {
    if (this.isSeen()) this.deliver();
    else this.missed = true;
  }

  /** For a session card, which shows the picture of a tab out of sight: true when a new one was sent. */
  sendForCard(): boolean {
    return this.missed && this.windowShows() && this.deliver();
  }

  /** The window said it shows. It is not asked as well: a late answer would leave a still screen's old picture. */
  windowShown(): void {
    if (this.missed && this.tabOnScreen) this.deliver();
  }

  private isSeen(): boolean {
    return this.tabOnScreen && this.windowShows();
  }

  /** Both are asked, since on Windows neither answer is trusted alone. */
  private windowShows(): boolean {
    const win = this.getWindow();
    return win !== null && win.isVisible() && !win.isMinimized();
  }

  private deliver(): boolean {
    if (!this.sendWhole()) return false;
    this.missed = false;
    return true;
  }
}
