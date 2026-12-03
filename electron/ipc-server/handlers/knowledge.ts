/**
 * MCP requests for the knowledge base (docs/KNOWLEDGE_BASE.md), each in the vault the request
 * reaches; a search that names no vault reads every open vault. Agent writes save at once, marked
 * for review, and every result says which vault.
 */

import type { AppState } from '../../services/state.js';
import type { ConduitVault } from '../../services/vault/vault.js';
import { isKbKind, type KbEditorRef, type KbKind, type KbScope } from '../../services/knowledge/kb-model.js';
import { createArticle, KbError, updateArticle, verifyArticle, type ArticleChanges, type KbVault } from '../../services/knowledge/kb-store.js';
import { knowledgeContext, MAX_HITS, readArticle, searchKnowledge } from '../../services/knowledge/kb-query.js';
import { dismissMigration, importNotes, logChange, type ImportedArticle } from '../../services/knowledge/kb-notes.js';
import { agentDisplayName } from '../agent-names.js';
import { notifyRendererEntryChanged, resolveEntryId } from '../entry-helpers.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import type { RequestVault, VaultLabel } from '../request-vault.js';
import type { AgentIdentity } from '../session-claims.js';
import { vaultFailure } from '../vault-guard.js';
import { isResponse, listedVaults, oneVault, vaultField } from './vault-reach.js';

export const KNOWLEDGE_REQUEST_TYPES = new Set([
  'KbContext', 'KbSearch', 'KbRead', 'KbWrite', 'KbLog', 'KbVerify', 'KbArchive', 'KbImportNotes', 'KbDismissMigration',
]);

type Reached = RequestVault<ConduitVault>;
type Payload = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function written(entry: { id: string; name: string; updated_at: string }, vault: { vault?: VaultLabel }) {
  notifyRendererEntryChanged();
  return successResponse({ id: entry.id, title: entry.name, updated_at: entry.updated_at, ...vault });
}

function queryOf(p: Payload): string {
  const query = str(p.query)?.trim();
  if (!query) throw new KbError('query is required');
  return query;
}

function failureOf(e: unknown): IpcResponse {
  if (e instanceof KbError) return errorResponse('INVALID_ARGUMENT', e.message);
  return vaultFailure('KB_ERROR', e);
}

/** Hits of every vault the search reaches, best first; equal scores keep vault order. */
function searchEveryVault(reached: Reached, query: string, kind: string | undefined): IpcResponse {
  const listed = listedVaults(reached);
  if ('type' in listed) return listed;
  const hits = listed.vaults.flatMap(({ vault, label }) =>
    searchKnowledge(vault as unknown as KbVault, query, { kind }).map((hit) => (label === null ? hit : { ...hit, vault: label })));
  return successResponse({ results: hits.sort((a, b) => b.score - a.score).slice(0, MAX_HITS), skipped_vaults: listed.skipped });
}

/** A folder id names a folder of the vault the request names; vault copies share folder ids too. */
function folderRefusal(vault: ConduitVault, folderId: string, label: VaultLabel | undefined): IpcResponse | null {
  if (label === undefined || vault.listFolders().some((f) => f.id === folderId)) return null;
  return errorResponse(
    'NOT_FOUND',
    `No folder with id ${folderId} in the vault "${label.name}" (id ${label.id}). List results say which vault each folder is in; name that vault.`,
  );
}

function changesFrom(p: Record<string, unknown>): ArticleChanges {
  return {
    title: str(p.title),
    kind: isKbKind(p.kind) ? p.kind : undefined,
    content: str(p.content),
    summary: str(p.summary),
    tags: Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === 'string') : undefined,
    pinned: typeof p.pinned === 'boolean' ? p.pinned : undefined,
    reason: str(p.reason),
  };
}

export async function handleKnowledgeRequest(
  request: { type: string; payload?: Payload },
  state: AppState,
  agent: AgentIdentity | null,
  reached: Reached,
): Promise<IpcResponse> {
  const p = request.payload ?? {};
  if (request.type === 'KbSearch' && reached.kind === 'every') {
    try {
      return searchEveryVault(reached, queryOf(p), str(p.kind));
    } catch (e) {
      return failureOf(e);
    }
  }
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  const kv = vault as unknown as KbVault;
  const named = vaultField(reached);
  const editor: KbEditorRef = { kind: 'agent', name: agentDisplayName(agent) };
  const entryId = () => {
    const id = str(p.entry_id);
    if (!id) throw new KbError('entry_id is required');
    return resolveEntryId(id, state);
  };

  try {
    switch (request.type) {
      case 'KbContext': {
        const folderId = str(p.folder_id);
        const refusal = folderId ? folderRefusal(vault, folderId, named.vault) : null;
        if (refusal) return refusal;
        return successResponse({ articles: knowledgeContext(kv, folderId ? { folder_id: folderId } : { entry_id: entryId() }), ...named });
      }
      case 'KbSearch': {
        const id = str(p.entry_id) ? entryId() : undefined;
        const hits = searchKnowledge(kv, queryOf(p), { kind: str(p.kind), entry_id: id });
        return successResponse({ results: hits.map((hit) => ({ ...hit, ...named })), skipped_vaults: [] });
      }
      case 'KbRead':
        return successResponse({ ...readArticle(kv, str(p.article_id) ?? ''), ...named });
      case 'KbWrite': {
        const articleId = str(p.article_id);
        if (articleId) {
          const changes = changesFrom(p);
          if (str(p.status) === 'active') changes.status = 'active';
          return written(vault.runNonInteractive(() => updateArticle(kv, articleId, changes, editor)), named);
        }
        const scope = str(p.scope) as KbScope | undefined;
        if (!isKbKind(p.kind)) throw new KbError('kind is required to create an article');
        const created = vault.runNonInteractive(() => createArticle(kv, {
          scope: scope ?? 'asset',
          entry_id: scope === 'asset' || !scope ? entryId() : null,
          folder_id: str(p.folder_id) ?? null,
          title: str(p.title) ?? '',
          kind: p.kind as KbKind,
          content: str(p.content) ?? '',
          summary: str(p.summary),
          tags: changesFrom(p).tags,
          pinned: typeof p.pinned === 'boolean' ? p.pinned : undefined,
          reason: str(p.reason),
        }, editor));
        return written(created, named);
      }
      case 'KbLog':
        return written(vault.runNonInteractive(() => logChange(kv, entryId(), str(p.text) ?? '', editor)), named);
      case 'KbVerify':
        return written(vault.runNonInteractive(() => verifyArticle(kv, str(p.article_id) ?? '', p.still_true !== false, str(p.note), editor)), named);
      case 'KbArchive':
        return written(vault.runNonInteractive(() => updateArticle(kv, str(p.article_id) ?? '', { status: 'archived' }, editor)), named);
      case 'KbImportNotes': {
        const articles = Array.isArray(p.articles) ? (p.articles as ImportedArticle[]) : [];
        const after = p.notes_after === 'pointer' ? 'pointer' : 'keep';
        const id = entryId();
        const created = vault.runNonInteractive(() => importNotes(kv, id, articles, after, editor));
        notifyRendererEntryChanged();
        return successResponse({ created: created.map((e) => ({ id: e.id, title: e.name })), notes: after === 'pointer' ? 'replaced with a pointer' : 'kept', ...named });
      }
      case 'KbDismissMigration': {
        const id = entryId();
        vault.runNonInteractive(() => dismissMigration(kv, id));
        notifyRendererEntryChanged();
        return successResponse({ id, dismissed: true, ...named });
      }
      default:
        return errorResponse('UNKNOWN_REQUEST', `Unknown knowledge request ${request.type}`);
    }
  } catch (e) {
    return failureOf(e);
  }
}
