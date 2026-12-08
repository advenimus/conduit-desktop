/**
 * Who may reach the app's IPC server. It never opens itself to every user: on Windows that would add
 * Everyone to the named pipe's access list, so the pipe keeps the system default, where other standard
 * accounts may only read and so cannot send a request. A Unix socket is made owner-only once it exists.
 * The rule is the same whether or not external agents are allowed; that switch is checked per request.
 */

import { isNamedPipe } from '../services/env-config.js';

export interface ListenAccess {
  readonly options: { readonly path: string; readonly readableAll: false; readonly writableAll: false };
  /** The mode to give the socket file after listening; null for a named pipe, which is no file. */
  readonly ownerOnlyMode: number | null;
}

export function listenAccess(socketPath: string): ListenAccess {
  return {
    options: { path: socketPath, readableAll: false, writableAll: false },
    ownerOnlyMode: isNamedPipe(socketPath) ? null : 0o600,
  };
}
