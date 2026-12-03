/**
 * The login of a session the user opens. An entry's login, or a stored login the user picked, is
 * read from its vault here in the main process, so the window never holds it; only a quick connect
 * uses what the user typed.
 */

import { VAULT_NOT_NAMED_MESSAGE } from '../ipc/manual-session.js';
import type { SessionOrigin } from './session-record.js';
import { ENTRY_TIER_LOCKED_MESSAGE, isEntryTierLockedIn, type TierEntry, type TierLockState } from './tier-lock.js';

export interface StoredLogin {
  readonly source?: string;
  readonly source_entry_id?: string | null;
  readonly username?: string | null;
  readonly password?: string | null;
  readonly domain?: string | null;
  readonly private_key?: string | null;
  readonly ssh_auth_method?: string | null;
}

/** The slice of an open vault a login is read from. */
export interface LoginVault {
  resolveCredential(entryId: string): StoredLogin | null;
  getCredential(id: string): StoredLogin;
}

export interface SessionLogin {
  username?: string;
  password?: string;
  domain?: string;
  privateKey?: string;
  /** The stored login's own choice between its key and its password for SSH. */
  sshAuthMethod?: string;
}

function present(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function login(stored: StoredLogin | null): SessionLogin {
  const fields: [keyof SessionLogin, string | undefined][] = [
    ['username', present(stored?.username)],
    ['password', present(stored?.password)],
    ['domain', present(stored?.domain)],
    ['privateKey', present(stored?.private_key)],
    ['sshAuthMethod', present(stored?.ssh_auth_method)],
  ];
  return Object.fromEntries(fields.filter(([, v]) => v !== undefined));
}

function entryLogin(vault: LoginVault, entryId: string): SessionLogin {
  const resolved = vault.resolveCredential(entryId);
  const credentialId = resolved?.source !== 'inline' ? present(resolved?.source_entry_id) : undefined;
  if (credentialId === undefined) return login(resolved);
  return login({ ...resolved, ssh_auth_method: vault.getCredential(credentialId).ssh_auth_method });
}

export function sessionLogin(
  vault: LoginVault | null,
  source: { entryId?: string | null; credentialId?: string | null },
  typed: SessionLogin,
): SessionLogin {
  const entryId = present(source.entryId);
  const credentialId = present(source.credentialId);
  if (entryId === undefined && credentialId === undefined) {
    return login({ username: typed.username, password: typed.password, domain: typed.domain, private_key: typed.privateKey });
  }
  if (vault === null) throw new Error(VAULT_NOT_NAMED_MESSAGE);
  return credentialId !== undefined ? login(vault.getCredential(credentialId)) : entryLogin(vault, entryId!);
}

/** The slice of an open vault a session opened from an entry reads. */
export interface EntryLoginVault extends LoginVault {
  getEntryMeta(id: string): { host?: string | null; port?: number | null };
  listEntries(): readonly TierEntry[];
}

/** A session's checked vault and entry (see openingManualSession). */
export interface CheckedOpening<V> {
  readonly origin: SessionOrigin;
  readonly vault: V | null;
}

/**
 * The login of a session whose vault and entry are checked: refused when the plan has locked the
 * entry, else read from the vault (or what the user typed, for a quick connect).
 */
export function openingLogin<V extends EntryLoginVault>(
  state: TierLockState,
  opening: CheckedOpening<V>,
  credentialId: string | null | undefined,
  typed: SessionLogin,
): SessionLogin {
  const { vault: ref, entryId } = opening.origin;
  if (opening.vault !== null && ref !== null && entryId !== null
    && isEntryTierLockedIn(state, { kind: ref.kind, vault: opening.vault }, entryId)) {
    throw new Error(ENTRY_TIER_LOCKED_MESSAGE);
  }
  return sessionLogin(opening.vault, { entryId, credentialId }, typed);
}

export const NO_HOST_MESSAGE = 'There is no host to connect to.';

/** Where a session connects: an entry's own saved address, or what the user typed for a quick connect. */
export function openingAddress<V extends EntryLoginVault>(
  opening: CheckedOpening<V>,
  typed: { host?: string | null; port?: number | null },
  defaultPort: number,
): { host: string; port: number } {
  const entryId = opening.origin.entryId;
  const from = opening.vault !== null && entryId !== null ? opening.vault.getEntryMeta(entryId) : typed;
  if (!from.host) throw new Error(NO_HOST_MESSAGE);
  return { host: from.host, port: from.port ?? defaultPort };
}

/** Entry types whose login is used only in the main process: the window never receives its password or key. */
const LOGIN_STAYS_IN_MAIN: ReadonlySet<string> = new Set(['ssh', 'rdp']);

export function loginStaysInMain(entryType: string): boolean {
  return LOGIN_STAYS_IN_MAIN.has(entryType);
}

export type WindowLogin<T> = T & { has_password: boolean; has_private_key: boolean };

/** What the window may see of an entry's resolved login: for SSH and RDP, who signs in but not the password or key. */
export function loginForWindow<T extends StoredLogin>(entryType: string, resolved: T | null): WindowLogin<T> | null {
  if (resolved === null) return null;
  const flags = { has_password: present(resolved.password) !== undefined, has_private_key: present(resolved.private_key) !== undefined };
  if (!loginStaysInMain(entryType)) return { ...resolved, ...flags };
  return { ...resolved, password: null, private_key: null, ...flags };
}
