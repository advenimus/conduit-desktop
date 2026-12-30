/** Which socket requests name the vault they act on, and the entries they act on in it. */

import { hasRefs } from '../services/secrets/secret-refs.js';
import { secretIdOf } from './handlers/secrets.js';
import type { VaultUse } from './vault-choice.js';

interface VaultRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

const EVERY = new Set(['EntryList', 'EntrySearch', 'CredentialList']);
/** The open-session list: every open vault's sessions and saved assets. */
const SESSION_LIST = 'ConnectionList';

/** Each request that acts on one vault, and the payload field naming the entry it acts on (null: it makes a new one). */
const ENTRY_FIELD: Readonly<Record<string, string | null>> = {
  EntryGetInfo: 'id',
  EntryUpdateNotes: 'id',
  CredentialGet: 'id',
  CredentialDelete: 'id',
  CredentialCreate: null,
  SshKeyGenerate: null,
  SecretCreate: 'owner_id',
  SecretCapture: 'owner_id',
  SecretRotate: 'secret',
  SecretCommit: 'secret',
  SecretDiscard: 'secret',
  CommandExecute: 'entry_id',
  ConnectionOpen: 'credential_id',
};

/** Requests that open a session of an asset, and the payload field naming that asset. */
const ASSET_SESSION_FIELD: Readonly<Record<string, string>> = {
  ConnectionOpenEntry: 'entry_id',
};

function entryFieldOf(type: string): string | null | undefined {
  if (Object.hasOwn(ASSET_SESSION_FIELD, type)) return ASSET_SESSION_FIELD[type];
  return Object.hasOwn(ENTRY_FIELD, type) ? ENTRY_FIELD[type] : undefined;
}

const SECRET_FIELD = 'secret';

/** Document and knowledge base requests that act on one vault, and every payload field naming an entry or article in it. */
const DOCUMENT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  EntryGetDocument: ['id'],
  DocumentCreate: [],
  DocumentUpdate: ['id'],
  KbContext: ['entry_id'],
  KbSearch: ['entry_id'],
  KbRead: ['article_id'],
  KbWrite: ['article_id', 'entry_id'],
  KbLog: ['entry_id'],
  KbVerify: ['article_id'],
  KbArchive: ['article_id'],
  KbImportNotes: ['entry_id'],
  KbDismissMigration: ['entry_id'],
};

function text(payload: Record<string, unknown>, field: string): string | null {
  const value = payload[field];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** A server typed in by hand signs in with a vault's secret only through a stored credential or a ref. */
function opensWithVaultSecret(payload: Record<string, unknown>): boolean {
  return text(payload, 'credential_id') !== null || ['username', 'password'].some((f) => hasRefs(text(payload, f) ?? ''));
}

/** null: the request acts on no vault (a session request reaches its own session's vault). */
export function vaultUseOf(request: VaultRequest): VaultUse | null {
  if (EVERY.has(request.type) || request.type === SESSION_LIST) return 'every';
  if (request.type === 'KbSearch') return text(request.payload ?? {}, 'entry_id') === null ? 'every' : 'one';
  if (Object.hasOwn(DOCUMENT_FIELDS, request.type)) return 'one';
  if (request.type === 'ConnectionOpen') return opensWithVaultSecret(request.payload ?? {}) ? 'one' : 'optional';
  return entryFieldOf(request.type) === undefined ? null : 'one';
}

/** The entry ids (or session ids) a request names; a missing or malformed one is left for the request to report. */
export function entryIdsOf(request: VaultRequest): string[] {
  if (Object.hasOwn(DOCUMENT_FIELDS, request.type)) {
    return DOCUMENT_FIELDS[request.type].map((f) => text(request.payload ?? {}, f)).filter((id): id is string => id !== null);
  }
  const field = entryFieldOf(request.type) ?? null;
  const id = field === null ? null : text(request.payload ?? {}, field);
  if (id === null) return [];
  if (field !== SECRET_FIELD) return [id];
  try {
    return [secretIdOf(id)];
  } catch {
    return [];
  }
}
