/** Document reads and writes, each in the vault the request reaches; every result says which vault. */

import type { AppState } from '../../services/state.js';
import type { ConduitVault } from '../../services/vault/vault.js';
import { isKbArticle } from '../../services/knowledge/kb-model.js';
import { updateArticle, type KbVault } from '../../services/knowledge/kb-store.js';
import { createWithSecrets, updateWithSecrets } from '../../services/secrets/embedded-secrets.js';
import { agentDisplayName } from '../agent-names.js';
import { notifyRendererEntryChanged, resolveEntryId } from '../entry-helpers.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import type { RequestVault } from '../request-vault.js';
import type { AgentIdentity } from '../session-claims.js';
import { vaultFailure } from '../vault-guard.js';
import { folderRefusal, isResponse, oneVault, vaultField } from './vault-reach.js';

export const DOCUMENT_REQUEST_TYPES = new Set(['EntryGetDocument', 'DocumentCreate', 'DocumentUpdate']);

type Reached = RequestVault<ConduitVault>;
type Payload = Record<string, unknown>;

const NOT_A_DOCUMENT = 'Entry is not a document type';

function read(payload: Payload, state: AppState, reached: Reached): IpcResponse {
  const { id } = payload as { id: string };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const entry = vault.getEntryMeta(resolveEntryId(id, state));
    if (entry.entry_type !== 'document') return errorResponse('INVALID_TYPE', NOT_A_DOCUMENT);
    const config = (entry.config ?? {}) as { content?: string };
    return successResponse({
      id: entry.id,
      name: entry.name,
      content: config.content ?? null,
      tags: entry.tags ?? [],
      created_at: entry.created_at,
      updated_at: entry.updated_at,
      ...vaultField(reached),
    });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

function create(payload: Payload, reached: Reached): IpcResponse {
  const { name, content, folder_id, tags } = payload as { name: string; content: string; folder_id: string | null; tags: string[] };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const refusal = folderRefusal(vault, folder_id, reached);
    if (refusal) return refusal;
    const { entry, converted } = vault.runNonInteractive(() => createWithSecrets(vault, {
      name,
      entry_type: 'document',
      // Empty text names the root, as for a list.
      folder_id: folder_id || undefined,
      config: { content },
      tags,
    }));
    notifyRendererEntryChanged();
    return successResponse({ id: entry.id, name: entry.name, created_at: entry.created_at, secrets_encrypted: converted, ...vaultField(reached) });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

function update(payload: Payload, state: AppState, agent: AgentIdentity | null, reached: Reached): IpcResponse {
  const { id, content, name: newName } = payload as { id: string; content: string; name: string | null };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const resolvedId = resolveEntryId(id, state);
    const existing = vault.getEntryMeta(resolvedId);
    if (existing.entry_type !== 'document') return errorResponse('INVALID_TYPE', NOT_A_DOCUMENT);
    if (isKbArticle(existing)) {
      // Articles keep a revision for every agent edit so the user can review and undo it.
      const editor = { kind: 'agent' as const, name: agentDisplayName(agent) };
      const article = vault.runNonInteractive(() => updateArticle(vault as unknown as KbVault, resolvedId, {
        content,
        ...(newName ? { title: newName } : {}),
        reason: 'Edited with document_update',
      }, editor));
      notifyRendererEntryChanged();
      return successResponse({ id: article.id, name: article.name, updated_at: article.updated_at, ...vaultField(reached) });
    }
    const changes: Record<string, unknown> = { config: { ...((existing.config ?? {}) as Record<string, unknown>), content } };
    if (newName) changes.name = newName;
    const { entry, converted } = vault.runNonInteractive(() => updateWithSecrets(vault, resolvedId, changes));
    notifyRendererEntryChanged();
    return successResponse({ id: entry.id, name: entry.name, updated_at: entry.updated_at, secrets_encrypted: converted, ...vaultField(reached) });
  } catch (e) {
    return vaultFailure('ENTRY_ERROR', e);
  }
}

export function handleDocumentRequest(
  request: { type: string; payload?: Payload },
  state: AppState,
  agent: AgentIdentity | null,
  reached: Reached,
): IpcResponse {
  const payload = request.payload ?? {};
  switch (request.type) {
    case 'EntryGetDocument': return read(payload, state, reached);
    case 'DocumentCreate': return create(payload, reached);
    case 'DocumentUpdate': return update(payload, state, agent, reached);
    default: return errorResponse('UNKNOWN_REQUEST', `Unknown document request ${request.type}`);
  }
}
