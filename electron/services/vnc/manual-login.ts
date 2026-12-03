/**
 * The login of a VNC session the user opens. An entry's login is read from its vault here, in the
 * main process, so the window never holds it; only a quick connect uses what the user typed.
 */

import { VAULT_NOT_NAMED_MESSAGE } from '../../ipc/manual-session.js';

interface StoredLogin {
  username: string | null;
  password: string | null;
}

/** The slice of an open vault the login is read from. */
export interface VncLoginVault {
  resolveCredential(entryId: string): StoredLogin | null;
  getCredential(id: string): StoredLogin;
}

export interface VncLogin {
  username?: string;
  password?: string;
}

function present(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function login(stored: StoredLogin | { username?: string; password?: string } | null): VncLogin {
  const username = present(stored?.username);
  const password = present(stored?.password);
  return { ...(username !== undefined ? { username } : {}), ...(password !== undefined ? { password } : {}) };
}

export function manualVncLogin(
  vault: VncLoginVault | null,
  source: { entryId?: string | null; credentialId?: string | null },
  typed: { username?: string; password?: string },
): VncLogin {
  const entryId = present(source.entryId);
  const credentialId = present(source.credentialId);
  if (entryId === undefined && credentialId === undefined) return login(typed);
  if (vault === null) throw new Error(VAULT_NOT_NAMED_MESSAGE);
  return login(credentialId !== undefined ? vault.getCredential(credentialId) : vault.resolveCredential(entryId!));
}
