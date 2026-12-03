/**
 * The asset a request acts on, for "This asset in this chat": the saved entry it names, or the entry
 * the session it names was opened to. A session opened to no saved entry is its own asset.
 */

import { assetKey } from '../services/chats/chat-approvals.js';
import { requestTarget } from './request-detail.js';

export interface SessionEntries {
  get(sessionId: string): { readonly origin: { readonly entryId: string | null } } | undefined;
}

export function requestAsset(type: string, payload: Record<string, unknown>, sessions: SessionEntries): string | null {
  const target = requestTarget(type, payload);
  if (target === null) return null;
  if (target.kind === 'entry') return assetKey({ entryId: target.id });
  const entryId = sessions.get(target.id)?.origin.entryId ?? null;
  return entryId === null ? assetKey({ sessionId: target.id }) : assetKey({ entryId });
}
