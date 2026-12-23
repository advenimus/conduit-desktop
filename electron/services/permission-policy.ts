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

/** What the policy asks of the web pages about the secrets typed into them (page-secret.ts). */
export interface PageSecrets {
  /** The page in `contents` holds a typed secret and an agent reached it: it may not write to the clipboard. */
  pageHoldsSecret(contents: unknown): boolean;
  /** Checks the page again for its typed secrets; never rejects. */
  recheckPage(contents: unknown): Promise<void>;
}

const NO_SECRETS: PageSecrets = { pageHoldsSecret: () => false, recheckPage: async () => {} };

/** `isAppUrl` names the app's own pages; every other page is web content. */
export function installPermissionPolicy(
  session: PermissionSession,
  isAppUrl: (url: string) => boolean,
  secrets: PageSecrets = NO_SECRETS,
): void {
  const allowed = (contents: unknown, permission: string, url: string): boolean => {
    const fromApp = isAppUrl(url);
    if (!fromApp && permission === CLIPBOARD_WRITE && secrets.pageHoldsSecret(contents)) return false;
    return permissionAllowed(permission, fromApp);
  };
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = details.requestingUrl ?? '';
    if (isAppUrl(url) || permission !== CLIPBOARD_WRITE || !secrets.pageHoldsSecret(contents)) {
      callback(allowed(contents, permission, url));
      return;
    }
    // The secret may be gone since the page was last checked (a single-page app signed in without a new route).
    void secrets.recheckPage(contents).then(() => callback(allowed(contents, permission, url)));
  });
  session.setPermissionCheckHandler((contents, permission, _origin, details) => {
    if (!details.requestingUrl) return false;
    return allowed(contents, permission, details.requestingUrl);
  });
}
