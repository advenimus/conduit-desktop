// @vitest-environment node
/**
 * Which VNC login types Conduit accepts, in order. Unit tests run in plain Node, which can do
 * anonymous TLS; the Electron main process cannot, so the list itself is what is checked here.
 */
import { describe, expect, it } from 'vitest';
import { vncCredentials, vncLoginOptions, vncSecurityTypes } from '../login.js';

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
  it('shares the screen and gives up after 15 seconds; the credentials go only to the login type that asks', () => {
    expect(vncLoginOptions({ host: 'mac.test', port: 5900, username: 'ana', password: 'pw' })).toEqual({
      security: vncSecurityTypes(true),
      shared: true,
      timeout: 15_000,
    });
  });

  it('an empty username is no username, so the types that log in a user are tried last', () => {
    expect(vncLoginOptions({ host: 'h', port: 5900, username: '', password: 'pw' }).security).toEqual(vncSecurityTypes(false));
  });
});

describe('VNC login credentials', () => {
  const entry = { host: 'h', port: 5900, username: 'ana', password: 'pw' };

  it('gives a login type only what it asks for', () => {
    expect(vncCredentials(entry, ['password'])).toEqual({ given: { password: 'pw' }, missing: [] });
    expect(vncCredentials(entry, ['username', 'password'])).toEqual({ given: { username: 'ana', password: 'pw' }, missing: [] });
  });

  it('an empty credential is no credential, so a server that wants one is reported as wanting it', () => {
    expect(vncCredentials({ ...entry, username: '' }, ['username', 'password'])).toEqual({ given: { password: 'pw' }, missing: ['username'] });
    expect(vncCredentials({ host: 'h', port: 5900, password: '' }, ['password'])).toEqual({ given: {}, missing: ['password'] });
  });
});
