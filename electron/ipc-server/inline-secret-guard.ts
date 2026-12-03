/**
 * Plaintext !!value!! spans (synced from older apps or imported, never converted to refs) leave
 * the main process only as [SECRET_n] tokens. Writes that may carry those tokens get the stored
 * values put back here, against the text as it is stored now.
 * Knowledge search masks where it searches (kb-query.ts), so a snippet never cuts a span in half.
 */

import type { AppState } from '../services/state.js';
import { maskSecrets, redactSecrets, restoreSecrets, type RedactedText } from '../services/secrets/inline-secrets.js';
import { resolveEntryId } from './entry-helpers.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { frontVault, type FrontVaultState } from './request-vault.js';

interface GuardRequest {
  type: string;
  payload?: Record<string, unknown>;
}

type Next = (request: GuardRequest) => Promise<IpcResponse>;

interface StoredEntry {
  notes: string | null;
  config: Record<string, unknown>;
}

export type InlineState = Pick<AppState, 'mcpConnections'> & FrontVaultState;

/** The vault whose stored text a write restores its tokens from. */
interface StoredVault {
  unlocked(): unknown;
}

/** The response field that holds stored notes or a stored body. */
const MASKED_FIELD: Readonly<Record<string, string>> = {
  EntryGetInfo: 'notes',
  EntryGetDocument: 'content',
  KbRead: 'content',
};

const notesOf = (e: StoredEntry): unknown => e.notes;
const contentOf = (e: StoredEntry): unknown => e.config.content;

/** Writes whose text may keep tokens: the id of the entry they change and which stored text the tokens came from. */
const RESTORED: Readonly<Record<string, { id: string; text: string; stored: (e: StoredEntry) => unknown }>> = {
  EntryUpdateNotes: { id: 'id', text: 'notes', stored: notesOf },
  DocumentUpdate: { id: 'id', text: 'content', stored: contentOf },
  KbWrite: { id: 'article_id', text: 'content', stored: contentOf },
};

function masked(type: string, response: IpcResponse): IpcResponse {
  const field = MASKED_FIELD[type];
  const payload = response.payload as Record<string, unknown>;
  const text = payload[field];
  if (typeof text !== 'string') return response;
  return { ...response, payload: { ...payload, [field]: maskSecrets(text) } };
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The stored text, redacted; null when it can't be read (locked, no such entry), so the request reports that itself. */
function storedText(state: InlineState, reached: StoredVault, id: unknown, stored: (e: StoredEntry) => unknown): RedactedText | null {
  try {
    const vault = reached.unlocked() as { getEntryMeta(id: string): StoredEntry };
    return redactSecrets(asText(stored(vault.getEntryMeta(resolveEntryId(id as string, state)))));
  } catch {
    return null;
  }
}

interface Restored {
  readonly request: GuardRequest;
  readonly removed: number | null;
}

function restored(request: GuardRequest, state: InlineState, reached: StoredVault): Restored {
  const payload = request.payload ?? {};
  const rule = RESTORED[request.type];
  if (rule && typeof payload[rule.text] === 'string') {
    const current = storedText(state, reached, payload[rule.id], rule.stored);
    if (!current) return { request, removed: null };
    const out = restoreSecrets(payload[rule.text] as string, current);
    return { request: { ...request, payload: { ...payload, [rule.text]: out.text } }, removed: out.secretsRemoved };
  }
  if (request.type === 'KbImportNotes' && Array.isArray(payload.articles)) {
    const current = storedText(state, reached, payload.entry_id, notesOf);
    if (!current) return { request, removed: null };
    const articles = payload.articles.map((a: Record<string, unknown>) => ({ ...a, content: restoreSecrets(asText(a.content), current).text }));
    return { request: { ...request, payload: { ...payload, articles } }, removed: null };
  }
  return { request, removed: null };
}

export async function guardInlineSecrets(
  request: GuardRequest,
  state: InlineState,
  next: Next,
  reached: StoredVault = frontVault(state),
): Promise<IpcResponse> {
  let write: Restored;
  try {
    write = restored(request, state, reached);
  } catch (e) {
    return errorResponse('INVALID_ARGUMENT', `${(e as Error).message} Nothing was saved.`);
  }
  const response = masked(request.type, await next(write.request));
  if (write.removed === null || response.type !== 'Success') return response;
  return { ...response, payload: { ...(response.payload as Record<string, unknown>), secrets_removed: write.removed } };
}
