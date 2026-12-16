// Every window and web view shares the default session, so one policy decides each browser permission.

export interface PermissionSession {
  setPermissionRequestHandler(
    handler: (
      webContents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: { requestingUrl?: string; isMainFrame: boolean },
    ) => void,
  ): void;
  setPermissionCheckHandler(
    handler: (webContents: unknown, permission: string, requestingOrigin: string, details: { requestingUrl?: string; isMainFrame: boolean }) => boolean,
  ): void;
}

/** What the app's own pages use: the clipboard (copy and terminal paste) and full screen. */
const APP_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);

/** What a web page may have: full screen and writing plain text to the clipboard. */
const WEB_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

export function permissionAllowed(permission: string, fromApp: boolean): boolean {
  return (fromApp ? APP_PERMISSIONS : WEB_PERMISSIONS).has(permission);
}

const CLIPBOARD_WRITE = 'clipboard-sanitized-write';

/**
 * `isAppUrl` names the app's own pages; every other page is web content. `holdsSecret` says whether a
 * page holds a secret typed into it: such a page may not write to the clipboard (copy-guard.ts).
 */
export function installPermissionPolicy(
  session: PermissionSession,
  isAppUrl: (url: string) => boolean,
  holdsSecret: (contents: unknown) => boolean = () => false,
): void {
  const allowed = (contents: unknown, permission: string, url: string): boolean => {
    const fromApp = isAppUrl(url);
    if (!fromApp && permission === CLIPBOARD_WRITE && holdsSecret(contents)) return false;
    return permissionAllowed(permission, fromApp);
  };
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allowed(contents, permission, details.requestingUrl ?? ''));
  });
  session.setPermissionCheckHandler((contents, permission, _origin, details) => {
    if (!details.requestingUrl) return false;
    return allowed(contents, permission, details.requestingUrl);
  });
}
