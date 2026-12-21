/**
 * The login of a session the user opens. An entry's login, or a stored login the user picked, is
 * read from its vault here in the main process, so the window never holds it; only a quick connect
 * uses what the user typed.
 */

import { VAULT_NOT_NAMED_MESSAGE } from '../ipc/manual-session.js';
import { isHiddenConfig } from './knowledge/kb-model.js';
import { RD_GATEWAY_CREDENTIAL_TYPE } from './rdp/gateway-config.js';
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
  getEntryMeta(id: string): { entry_type: string; credential_type?: string | null; config?: unknown };
}

export const NOT_A_LOGIN_MESSAGE = 'That is not a stored login. Pick one from the list.';

/** A picked stored login: a credential the user sees in the pickers, not a gateway, an article or a secret in notes. */
function pickedLogin(vault: LoginVault, id: string): StoredLogin {
  const meta = vault.getEntryMeta(id);
  if (meta.entry_type !== 'credential' || meta.credential_type === RD_GATEWAY_CREDENTIAL_TYPE || isHiddenConfig(meta.config)) {
    throw new Error(NOT_A_LOGIN_MESSAGE);
  }
  return vault.getCredential(id);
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
  return credentialId !== undefined ? login(pickedLogin(vault, credentialId)) : entryLogin(vault, entryId!);
}

/** The slice of an open vault a session opened from an entry reads. */
export interface EntryLoginVault extends LoginVault {
  getEntryMeta(id: string): ReturnType<LoginVault['getEntryMeta']> & { host?: string | null; port?: number | null };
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

/** The name an RDP session signs in to instead of the address: an entry's own saved one, or what was typed for a quick connect. */
export function openingHostname<V extends EntryLoginVault>(opening: CheckedOpening<V>, typed: string | null | undefined): string | undefined {
  const entryId = opening.origin.entryId;
  if (opening.vault === null || entryId === null) return present(typed);
  const { config } = opening.vault.getEntryMeta(entryId);
  const saved = typeof config === 'object' && config !== null ? (config as { hostname?: unknown }).hostname : undefined;
  return typeof saved === 'string' ? present(saved) : undefined;
}

/** The page a web session opens: an entry's own saved address (its host, else its name), or the URL typed for a quick connect. */
export function openingWebUrl<V extends { getEntryMeta(id: string): { name: string; host?: string | null } }>(opening: CheckedOpening<V>, typed: unknown): string {
  const entryId = opening.origin.entryId;
  if (opening.vault !== null && entryId !== null) {
    const entry = opening.vault.getEntryMeta(entryId);
    return entry.host || entry.name;
  }
  if (typeof typed !== 'string' || typed === '') throw new Error(NO_HOST_MESSAGE);
  return typed;
}

export type WindowLogin<T> = Omit<T, 'password' | 'private_key'> & { has_password: boolean; has_private_key: boolean };

/** What the window may see of an entry's resolved login: who signs in, and whether there is a password or key. */
export function loginForWindow<T extends StoredLogin>(resolved: T | null): WindowLogin<T> | null {
  if (resolved === null) return null;
  const { password, private_key, ...rest } = resolved;
  return { ...rest, has_password: present(password) !== undefined, has_private_key: present(private_key) !== undefined };
}
