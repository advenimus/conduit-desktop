/**
 * Page scripts run in the document a caller checked, never a later one.
 *
 * Electron's `executeJavaScript` and `executeJavaScriptInIsolatedWorld` wait while the main frame
 * loads and then run in whatever document the tab shows: once a navigation is under way, that is the
 * next page, which no guard, site check or mark was made on. So a script is handed to Electron only
 * while no load is under way, which Electron sends at once, and only if the tab still shows the
 * document it was asked for.
 */

import { mustStillBeWanted } from '../request-caller.js';

export const PAGE_CHANGED = 'The page changed before Conduit could act on it. Nothing was done.';

export class PageChangedError extends Error {
  constructor() {
    super(PAGE_CHANGED);
    this.name = 'PageChangedError';
  }
}

/** The slice of a tab's webContents this reads. */
export interface LoadingContents {
  isDestroyed(): boolean;
  getURL(): string;
  isLoadingMainFrame(): boolean;
  once(event: 'did-stop-loading' | 'destroyed', listener: () => void): unknown;
  removeListener(event: 'did-stop-loading' | 'destroyed', listener: () => void): unknown;
}

/** Electron's own condition for running a script at once rather than after the load. */
function loading(contents: LoadingContents): boolean {
  return contents.getURL() === '' || contents.isLoadingMainFrame();
}

function untilLoaded(contents: LoadingContents): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      contents.removeListener('did-stop-loading', done);
      contents.removeListener('destroyed', done);
      resolve();
    };
    contents.once('did-stop-loading', done);
    contents.once('destroyed', done);
  });
}

/**
 * Runs `run` once the tab is not loading, if `document()` still gives what it gave when this was
 * called; else rejects with PageChangedError and runs nothing. Call it in the same turn as the check
 * it acts on.
 */
export async function inCheckedDocument<T>(contents: LoadingContents, document: () => number, run: () => Promise<T>): Promise<T> {
  const checked = document();
  while (!contents.isDestroyed() && document() === checked && loading(contents)) await untilLoaded(contents);
  if (contents.isDestroyed() || document() !== checked) throw new PageChangedError();
  mustStillBeWanted();
  return run();
}
