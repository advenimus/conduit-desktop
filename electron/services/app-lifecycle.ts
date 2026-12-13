/**
 * Shared app lifecycle state — avoids circular imports between main.ts and IPC modules.
 */

let _isQuitting = false;

export function isQuitting(): boolean {
  return _isQuitting;
}

export function setIsQuitting(value: boolean): void {
  _isQuitting = value;
}

let relaunchAsked = false;

/**
 * The app starts again after the next quit that goes ahead. Electron's relaunch starts its helper at
 * once and that helper waits for this process to exit, so main calls it only as the quit happens.
 */
export function setRelaunchOnQuit(value: boolean): void {
  relaunchAsked = value;
}

export function relaunchOnQuit(): boolean {
  return relaunchAsked;
}
