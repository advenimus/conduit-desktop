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

/** `isAppUrl` names the app's own pages; every other page is web content. */
export function installPermissionPolicy(session: PermissionSession, isAppUrl: (url: string) => boolean): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(permissionAllowed(permission, isAppUrl(details.requestingUrl ?? '')));
  });
  session.setPermissionCheckHandler((_contents, permission, _origin, details) => {
    if (!details.requestingUrl) return false;
    return permissionAllowed(permission, isAppUrl(details.requestingUrl));
  });
}
