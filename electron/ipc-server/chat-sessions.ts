/**
 * A session one of Conduit's chats opened belongs to that chat: no other chat and no external agent
 * types, clicks, navigates or closes in it. Reading it is still allowed. An asset that takes one
 * connection at a time makes the second chat wait for the first.
 */

import type { ChatRef } from '../services/request-caller.js';
import type { SessionOpener } from '../services/session-record.js';
import { actingSessionId, isSharedScreenProtocol } from './agent-requests.js';

export const SESSION_OF_ANOTHER_CHAT_CODE = 'SESSION_OF_ANOTHER_CHAT';

interface OwnedRecord {
  readonly name?: string;
  readonly connection_type: string;
  readonly origin: { readonly openedBy: SessionOpener };
}

export interface ChatSessionLookup {
  get(sessionId: string): OwnedRecord | undefined;
}

interface ErrorResponse {
  type: 'Error';
  payload: { code: string; message: string; reason: 'other_chat' };
}

/** The chat that owns the session when it is not `caller`'s; null when the caller may act in it. */
export function otherOwner(record: OwnedRecord | undefined, caller: Pick<ChatRef, 'id'> | null): ChatRef | null {
  const openedBy = record?.origin.openedBy;
  if (openedBy?.kind !== 'chat') return null;
  return caller !== null && caller.id === openedBy.chat.id ? null : openedBy.chat;
}

function reading(connectionType: string): string {
  return connectionType === 'ssh' || connectionType === 'local_shell' ? 'terminal_read_pane' : 'screenshots';
}

export function anotherChatMessage(owner: ChatRef, record: OwnedRecord): string {
  const which = record.name ? `This session (${record.name})` : 'This session';
  const head = `${which} belongs to another Conduit chat ("${owner.name}"). Do not act in it.`;
  if (isSharedScreenProtocol(record.connection_type)) {
    return `${head} This asset takes one connection at a time, so do not open a second one. ` +
      `Tell the user you are waiting for the other chat to finish with it, and try again later. Reading it (${reading(record.connection_type)}) is still allowed.`;
  }
  return `${head} Open your own session for the same entry with connection_open_entry, or local_shell_create for a local shell. ` +
    `Reading it (${reading(record.connection_type)}) is still allowed.`;
}

export function anotherChatResponse(owner: ChatRef, record: OwnedRecord): ErrorResponse {
  return { type: 'Error', payload: { code: SESSION_OF_ANOTHER_CHAT_CODE, message: anotherChatMessage(owner, record), reason: 'other_chat' } };
}

/** The refusal for an acting request on a session another chat owns, or null when the request may run. */
export function anotherChatRefusal(
  request: { type: string; payload?: Record<string, unknown> },
  caller: Pick<ChatRef, 'id'> | null,
  records: ChatSessionLookup,
): ErrorResponse | null {
  const sessionId = actingSessionId(request.type, request.payload);
  if (!sessionId) return null;
  const record = records.get(sessionId);
  const owner = otherOwner(record, caller);
  return owner && record ? anotherChatResponse(owner, record) : null;
}
