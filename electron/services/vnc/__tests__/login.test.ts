// @vitest-environment node
/**
 * Which VNC login types Conduit accepts, in order. Unit tests run in plain Node, which can do
 * anonymous TLS; the Electron main process cannot, so the list itself is what is checked here.
 */
import { describe, expect, it } from 'vitest';
import { vncLoginOptions, vncSecurityTypes } from '../login.js';

const NONE = 1, VNC = 2, RA2 = 5, RA2NE = 6, TIGHT = 16, ARD = 30, MS_LOGON_II = 113, RA2_256 = 129, RA2NE_256 = 130;
const PLAIN = 256, TLS_NONE = 257, TLS_VNC = 258, TLS_PLAIN = 259, X509_NONE = 260, X509_VNC = 261, X509_PLAIN = 262;

describe('VNC login types', () => {
  it('with a username: no login, then Apple, the RSA-AES types, MS Logon II, a VNC password, Tight', () => {
    expect(vncSecurityTypes(true)).toEqual([NONE, ARD, RA2_256, RA2, RA2NE_256, RA2NE, MS_LOGON_II, VNC, TIGHT]);
  });

  // Last, so a password-only type wins, and a Mac with VNC passwords off (only Apple's user logins)
  // is reported as needing a username rather than as offering nothing Conduit supports.
  it('without a username: no login, the RSA-AES types, a VNC password, Tight, then the user logins', () => {
    expect(vncSecurityTypes(false)).toEqual([NONE, RA2_256, RA2, RA2NE_256, RA2NE, VNC, TIGHT, ARD, MS_LOGON_II]);
  });

  it.each([true, false])('never offers anonymous TLS, clear-text Plain or a certificate login (username %s)', (hasUsername) => {
    for (const type of [PLAIN, TLS_NONE, TLS_VNC, TLS_PLAIN, X509_NONE, X509_VNC, X509_PLAIN]) {
      expect(vncSecurityTypes(hasUsername)).not.toContain(type);
    }
  });
});

describe('VNC login options', () => {
  it('logs in with the username and password, shares the screen and gives up after 15 seconds', () => {
    expect(vncLoginOptions({ host: 'mac.test', port: 5900, username: 'ana', password: 'pw' })).toEqual({
      username: 'ana',
      password: 'pw',
      security: vncSecurityTypes(true),
      shared: true,
      timeout: 15_000,
    });
  });

  it('an empty username is no username, so the types that log in a user are tried last', () => {
    const options = vncLoginOptions({ host: 'h', port: 5900, username: '', password: 'pw' });
    expect(options).not.toHaveProperty('username');
    expect(options.security).toEqual(vncSecurityTypes(false));
  });

  it('an empty password is no password, so a server that wants one says so instead of refusing it', () => {
    expect(vncLoginOptions({ host: 'h', port: 5900, password: '' })).not.toHaveProperty('password');
    expect(vncLoginOptions({ host: 'h', port: 5900 })).toEqual({ security: vncSecurityTypes(false), shared: true, timeout: 15_000 });
  });
});
