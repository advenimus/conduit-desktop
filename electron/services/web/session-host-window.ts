import { BrowserWindow } from 'electron';
import { isQuitting } from '../app-lifecycle.js';
import { SessionHost } from './session-host.js';

const HOST_WIDTH = 1280;
const HOST_HEIGHT = 800;

/** The never-shown window behind the session host: a blank page with no preload and no app access. */
function createSessionHostWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: HOST_WIDTH,
    height: HOST_HEIGHT,
    show: false,
    skipTaskbar: true,
    title: 'Conduit web sessions',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  if (process.platform === 'darwin') win.excludedFromShownWindowsMenu = true;
  win.loadURL('about:blank').catch((err: unknown) => {
    console.error('[web] the session host page did not load', { name: err instanceof Error ? err.name : 'Error' });
  });
  return win;
}

/**
 * The session host on macOS, where a never-shown window was proven to keep pages running and
 * capturable. Null elsewhere: there a view off screen stays in no window, as before.
 */
export function createSessionHost(platform: NodeJS.Platform = process.platform): SessionHost<BrowserWindow> | null {
  return platform === 'darwin' ? new SessionHost(createSessionHostWindow, isQuitting) : null;
}
