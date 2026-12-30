/**
 * How Conduit logs in to a VNC server from the main process: which login types it accepts, in
 * order, and with which credentials. rfb2 tries only the first type both sides have, with no
 * fallback, so the list has to be right before connecting.
 */

import { security as S, type Credentials } from 'rfb2';

export interface VncConfig {
  host: string;
  port: number;
  password?: string;
  username?: string;
}

export type VncCredentialName = 'username' | 'password';

/** How long connecting and logging in may take, together. */
export const VNC_LOGIN_TIMEOUT_MS = 15_000;

/**
 * What rfb2 is given to log in; the socket is opened separately. The credentials are not in it:
 * each login type asks for the ones it sends (see `vncCredentials`), so Conduit knows what was tried.
 */
export interface VncLogin {
  security: number[];
  shared: true;
  timeout: number;
}

export function vncLoginOptions(config: VncConfig): VncLogin {
  return {
    security: vncSecurityTypes(Boolean(config.username)),
    shared: true,
    timeout: VNC_LOGIN_TIMEOUT_MS,
  };
}

/**
 * The credentials a login type asks for that the entry holds, and the ones it lacks. Empty
 * credentials count as none, so a server that wants one is reported as wanting it.
 */
export function vncCredentials(
  config: VncConfig,
  needs: readonly VncCredentialName[],
): { given: Credentials; missing: VncCredentialName[] } {
  const given: Credentials = {};
  const missing: VncCredentialName[] = [];
  for (const name of needs) {
    const value = config[name];
    if (value) given[name] = value;
    else missing.push(name);
  }
  return { given, missing };
}

/**
 * Without a username the types that log in a user (Apple Remote Desktop, MS Logon II) come last:
 * a password-only type wins when the server has one, and a server with only user logins (a Mac with
 * VNC passwords off) is reported as needing a username instead of offering nothing usable.
 *
 * Anonymous TLS (TLSNone, TLSVnc, TLSPlain) is left out because Electron's TLS library has no
 * anonymous ciphers, so those logins always fail there. VeNCrypt Plain is left out because it sends
 * the password in clear. The certificate types (X509*) need a certificate the user trusts.
 */
export function vncSecurityTypes(hasUsername: boolean): number[] {
  const rsaAes = [S.RA2_256, S.RA2, S.RA2ne_256, S.RA2ne];
  return hasUsername
    ? [S.None, S.ARD, ...rsaAes, S.MSLogonII, S.VNC, S.Tight]
    : [S.None, ...rsaAes, S.VNC, S.Tight, S.ARD, S.MSLogonII];
}
