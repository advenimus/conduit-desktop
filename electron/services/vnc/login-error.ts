/**
 * Plain words for why a VNC connection failed or ended, from rfb2's error codes. Messages name
 * the server's address but never a credential.
 */

import { RfbError } from 'rfb2';
import type { VncCredentialName } from './login.js';

export interface VncErrorContext {
  host: string;
  port: number;
  /** The credentials the login type tried asked for; none when it asked for nothing. */
  asked?: readonly VncCredentialName[];
  /** What the server asked for that the entry did not have, when it asked. */
  missing?: readonly VncCredentialName[];
}

const TOO_MANY_FAILURES = /too many (security|authentication) failures/i;

function notAccepted(asked: readonly VncCredentialName[] = []): string {
  const refused = 'The VNC server did not accept the login.';
  if (asked.includes('username')) return `${refused} Check the username and password.`;
  if (asked.includes('password')) return `${refused} Check the password.`;
  return refused;
}

export function vncErrorMessage(err: unknown, context: VncErrorContext): string {
  const address = `${context.host}:${context.port}`;
  if (!(err instanceof RfbError)) return `The VNC connection failed: ${err instanceof Error ? err.message : String(err)}`;
  switch (err.code) {
    case 'AUTH_FAILED':
      return notAccepted(context.asked);
    case 'AUTH_REQUIRED':
      return context.missing?.includes('username')
        ? "This VNC server needs a username and password. Add both to the entry's credential."
        : "This VNC server needs a password. Add it to the entry's credential.";
    case 'UNSUPPORTED_SECURITY':
      return 'This VNC server offers no login method Conduit supports.';
    case 'SERVER_REFUSED':
      if (err.reason !== undefined && TOO_MANY_FAILURES.test(err.reason)) {
        return 'The VNC server is refusing logins for now after too many failed tries. Wait a moment and try again.';
      }
      return err.reason ? `The VNC server refused the connection: ${err.reason}` : 'The VNC server refused the connection.';
    case 'TLS_FAILED':
      return 'The secure connection to the VNC server failed.';
    case 'CONNECTION_FAILED':
      return `Could not reach the VNC server at ${address}.`;
    case 'TIMEOUT':
      return `The VNC server at ${address} did not answer in time.`;
    case 'NOT_RFB':
      return `${address} does not answer like a VNC server.`;
    case 'CONNECTION_CLOSED':
      return 'The VNC server closed the connection.';
    default:
      return `The VNC connection failed: ${err.message}`;
  }
}
