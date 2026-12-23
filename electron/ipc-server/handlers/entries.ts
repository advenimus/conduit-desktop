/** Entry reads, searches and notes writes, each in the vault the request reaches; every result says which vault. */

import type { AppState } from '../../services/state.js';
import type { ConduitVault } from '../../services/vault/vault.js';
import { knowledgeBlock } from '../../services/knowledge/kb-query.js';
import type { KbVault } from '../../services/knowledge/kb-store.js';
import { isHiddenEntry } from '../../services/knowledge/kb-model.js';
import { updateWithSecrets } from '../../services/secrets/embedded-secrets.js';
import { notifyRendererEntryChanged, resolveEntryId } from '../entry-helpers.js';
import { gatewayInfo } from '../gateway-info.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import type { RequestVault, VaultLabel } from '../request-vault.js';
import { vaultFailure } from '../vault-guard.js';
import { isResponse, listedVaults, oneVault, vaultField } from './vault-reach.js';

export const ENTRY_REQUEST_TYPES = new Set(['EntryGetInfo', 'EntryUpdateNotes', 'EntryList', 'EntrySearch']);

type Reached = RequestVault<ConduitVault>;
type Payload = Record<string, unknown>;
type Entry = ReturnType<ConduitVault['listEntries']>[number];

const SEARCH_LIMIT = 50;

function entryInfo(payload: Payload, state: AppState, reached: Reached): IpcResponse {
  const { id, include_notes } = payload as { id: string; include_notes?: boolean };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const entry = vault.getEntryMeta(resolveEntryId(id, state));
    const result: Record<string, unknown> = {
      id: entry.id,
      name: entry.name,
      entry_type: entry.entry_type,
      host: entry.host ?? null,
      port: entry.port ?? null,
      tags: entry.tags ?? [],
      folder_id: entry.folder_id ?? null,
      is_favorite: entry.is_favorite ?? false,
      credential_id: entry.credential_id ?? null,
      username: entry.username ?? null,
      domain: entry.domain ?? null,
      created_at: entry.created_at,
      updated_at: entry.updated_at,
      has_conflict: reached.hasConflict(entry.id),
      ...vaultField(reached),
      ...gatewayInfo(vault, entry),
    };
    if (include_notes) result.notes = entry.notes ?? '';
    if (!isHiddenEntry(entry)) result.knowledge = knowledgeBlock(vault as unknown as KbVault, entry);
    return successResponse(result);
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

function updateNotes(payload: Payload, state: AppState, reached: Reached): IpcResponse {
  const { id, notes } = payload as { id: string; notes: string };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const { entry, converted } = vault.runNonInteractive(() => updateWithSecrets(vault, resolveEntryId(id, state), { notes }));
    notifyRendererEntryChanged();
    return successResponse({ id: entry.id, name: entry.name, updated_at: entry.updated_at, secrets_encrypted: converted, ...vaultField(reached) });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

interface Found {
  readonly entry: Entry;
  readonly label: VaultLabel | null;
}

function shown(e: Entry, label: VaultLabel | null): Record<string, unknown> {
  return {
    id: e.id,
    name: e.name,
    entry_type: e.entry_type,
    host: e.host ?? null,
    port: e.port ?? null,
    folder_id: e.folder_id ?? null,
    tags: e.tags ?? [],
    ...(label === null ? {} : { vault: label }),
  };
}

/** Every visible entry of every vault the request reaches, in vault order. Knowledge articles and embedded secrets have their own tools. */
function entriesOf(reached: Reached, entryType: string | null): IpcResponse | { found: Found[]; skipped: unknown[] } {
  const listed = listedVaults(reached);
  if ('type' in listed) return listed;
  const found = listed.vaults.flatMap(({ vault, label }) =>
    vault.listEntries().filter((e) => !isHiddenEntry(e) && (!entryType || e.entry_type === entryType)).map((entry) => ({ entry, label })),
  );
  return { found, skipped: listed.skipped };
}

function list(payload: Payload, reached: Reached): IpcResponse {
  const { entry_type, folder_id, tags, limit } = payload as { entry_type: string | null; folder_id: string | null; tags: string[] | null; limit: number | null };
  try {
    const all = entriesOf(reached, entry_type);
    if ('type' in all) return all;
    let found = all.found;
    // Empty text names the root: the entries in no folder.
    if (folder_id !== null && folder_id !== undefined) found = found.filter(({ entry }) => (entry.folder_id || null) === (folder_id || null));
    if (tags && tags.length > 0) found = found.filter(({ entry }) => tags.every((t) => (entry.tags ?? []).includes(t)));
    if (limit && limit > 0) found = found.slice(0, limit);
    return successResponse({
      entries: found.map(({ entry, label }) => ({
        ...shown(entry, label),
        is_favorite: entry.is_favorite ?? false,
        created_at: entry.created_at,
        updated_at: entry.updated_at,
      })),
      skipped_vaults: all.skipped,
    });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

function search(payload: Payload, reached: Reached): IpcResponse {
  const { query, entry_type, limit } = payload as { query: string; entry_type: string | null; limit: number | null };
  try {
    const all = entriesOf(reached, entry_type);
    if ('type' in all) return all;
    const needle = (query ?? '').toLowerCase().trim();
    const matches = needle === '' ? [] : all.found.filter(({ entry }) =>
      (entry.name ?? '').toLowerCase().includes(needle) || (entry.host ?? '').toLowerCase().includes(needle));
    const capped = matches.slice(0, limit && limit > 0 ? limit : SEARCH_LIMIT);
    return successResponse({ entries: capped.map(({ entry, label }) => shown(entry, label)), skipped_vaults: all.skipped });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

export function handleEntryRequest(request: { type: string; payload?: Payload }, state: AppState, reached: Reached): IpcResponse {
  const payload = request.payload ?? {};
  switch (request.type) {
    case 'EntryGetInfo': return entryInfo(payload, state, reached);
    case 'EntryUpdateNotes': return updateNotes(payload, state, reached);
    case 'EntryList': return list(payload, reached);
    case 'EntrySearch': return search(payload, reached);
    default: return errorResponse('UNKNOWN_REQUEST', `Unknown entry request ${request.type}`);
  }
}
