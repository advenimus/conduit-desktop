// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { installPermissionPolicy, type PageSecrets, type PermissionSession } from '../permission-policy.js';

const APP_PAGE = 'http://localhost:5173/';
const WEB_PAGE = 'https://site.example.com/login';
const isAppUrl = (url: string) => url.startsWith(APP_PAGE);

type RequestHandler = Parameters<PermissionSession['setPermissionRequestHandler']>[0];
type CheckHandler = Parameters<PermissionSession['setPermissionCheckHandler']>[0];

function stubSession(secrets?: PageSecrets) {
  let request: RequestHandler | null = null;
  let check: CheckHandler | null = null;
  const session: PermissionSession = {
    setPermissionRequestHandler: (h) => {
      request = h;
    },
    setPermissionCheckHandler: (h) => {
      check = h;
    },
  };
  installPermissionPolicy(session, isAppUrl, secrets);
  const answered = (permission: string, details: { requestingUrl: string; externalURL?: string }, contents: unknown = null): Promise<boolean> =>
    new Promise((resolve) => request!(contents, permission, resolve, { isMainFrame: true, ...details }));
  const asked = (permission: string, details: { requestingUrl: string; externalURL?: string }, contents: unknown = null): boolean => {
    let granted: boolean | null = null;
    request!(contents, permission, (g) => (granted = g), { isMainFrame: true, ...details });
    if (granted === null) throw new Error('no answer');
    return granted;
  };
  const checked = (permission: string, requestingUrl: string | undefined, origin = '', contents: unknown = null): boolean =>
    check!(contents, permission, origin, { isMainFrame: true, requestingUrl });
  return { asked, answered, checked };
}

describe('browser permissions', () => {
  it('a web page that holds a typed secret an agent could carry out may not write to the clipboard; other pages and the app may', async () => {
    const marked = { id: 7 };
    const other = { id: 8 };
    const { answered, asked, checked } = stubSession({ pageHoldsSecret: (contents) => contents === marked, recheckPage: async () => {} });
    expect(await answered('clipboard-sanitized-write', { requestingUrl: WEB_PAGE }, marked)).toBe(false);
    expect(checked('clipboard-sanitized-write', WEB_PAGE, '', marked)).toBe(false);
    expect(asked('clipboard-sanitized-write', { requestingUrl: WEB_PAGE }, other)).toBe(true);
    expect(checked('clipboard-sanitized-write', APP_PAGE, '', marked)).toBe(true);
    expect(asked('fullscreen', { requestingUrl: WEB_PAGE }, marked)).toBe(true);
  });

  it('checks the page again before refusing its clipboard write, and allows it once the secret is gone', async () => {
    const page = { id: 7 };
    let holds = true;
    const rechecked: unknown[] = [];
    const { answered } = stubSession({
      pageHoldsSecret: () => holds,
      recheckPage: async (contents) => {
        rechecked.push(contents);
        holds = false;
      },
    });
    expect(await answered('clipboard-sanitized-write', { requestingUrl: WEB_PAGE }, page)).toBe(true);
    expect(rechecked).toEqual([page]);
  });

  it('a web page may not read the clipboard', () => {
    const { asked, checked } = stubSession();
    expect(asked('clipboard-read', { requestingUrl: WEB_PAGE })).toBe(false);
    expect(checked('clipboard-read', WEB_PAGE)).toBe(false);
  });

  it('a web page may not open a conduit:// link or any other outside handler', () => {
    const { asked } = stubSession();
    expect(asked('openExternal', { requestingUrl: WEB_PAGE, externalURL: 'conduit://auth/callback#user_id=u&session=s' })).toBe(false);
    expect(asked('openExternal', { requestingUrl: WEB_PAGE, externalURL: 'search-ms:query=x' })).toBe(false);
    expect(asked('openExternal', { requestingUrl: WEB_PAGE, externalURL: 'mailto:a@example.com' })).toBe(false);
  });

  it('a web page may go full screen and write plain text to the clipboard', () => {
    const { asked, checked } = stubSession();
    expect(asked('fullscreen', { requestingUrl: WEB_PAGE })).toBe(true);
    expect(asked('clipboard-sanitized-write', { requestingUrl: WEB_PAGE })).toBe(true);
    expect(checked('clipboard-sanitized-write', WEB_PAGE)).toBe(true);
  });

  it('a web page gets no camera, microphone, location, notifications or devices', () => {
    const { asked, checked } = stubSession();
    for (const permission of ['media', 'geolocation', 'notifications', 'midiSysex', 'hid', 'usb', 'serial', 'display-capture', 'pointerLock', 'unknown']) {
      expect(asked(permission, { requestingUrl: WEB_PAGE })).toBe(false);
      expect(checked(permission, WEB_PAGE)).toBe(false);
    }
  });

  it("the app's own pages may read and write the clipboard", () => {
    const { asked, checked } = stubSession();
    expect(asked('clipboard-read', { requestingUrl: `${APP_PAGE}picker.html` })).toBe(true);
    expect(asked('clipboard-sanitized-write', { requestingUrl: APP_PAGE })).toBe(true);
    expect(checked('clipboard-read', APP_PAGE)).toBe(true);
  });

  it("the app's own pages get nothing they do not use", () => {
    const { asked } = stubSession();
    expect(asked('openExternal', { requestingUrl: APP_PAGE, externalURL: 'conduit://auth/callback' })).toBe(false);
    expect(asked('media', { requestingUrl: APP_PAGE })).toBe(false);
  });

  it('a check with no page is refused', () => {
    const { checked } = stubSession();
    expect(checked('clipboard-read', undefined, '')).toBe(false);
  });
});
