// What the window should show when the tray or a notification opens it. The window may still be
// loading, so it takes the ask when it is ready rather than being told once and missing it.

import type { TrayOpen } from './tray-status.js';

export type WindowShows = TrayOpen | { readonly kind: 'new_chat' };

export class WindowIntent {
  private pending: WindowShows | null = null;

  set(shows: WindowShows): void {
    this.pending = shows;
  }

  take(): WindowShows | null {
    const shows = this.pending;
    this.pending = null;
    return shows;
  }
}
