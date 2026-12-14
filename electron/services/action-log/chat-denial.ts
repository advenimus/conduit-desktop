/**
 * A tool call the user denied in one of Conduit's chats never reaches the main process, so the chat
 * writes its record itself: the chat, the vault and asset it would have reached, the question and
 * who answered it. The chat's name is scrubbed as every record's is.
 */

import type { DeniedChatCall } from '../chats/chat-tool-approval.js';
import { ACTION_RECORD_VERSION, type ActionRecord } from './action-record.js';
import { redactChatName, type Scrub } from './action-redaction.js';

const NAME_MAX = 64;
const TEXT_MAX = 400;
const DENIED_CODE = 'APPROVAL_DENIED';

export interface ChatDenialFacts {
  readonly id: string;
  readonly at: number;
  readonly userId: string | null;
  readonly vaultKind: 'personal' | 'team';
  /** Scrubs the open vaults' values out of the chat's name; null when no vault is open. */
  readonly scrub: () => Scrub | null;
}

export function chatDenialRecord(call: DeniedChatCall, facts: ChatDenialFacts): ActionRecord {
  const answer = call.answer.kind === 'answer' ? call.answer : null;
  const chatName = redactChatName(call.chat.name, facts.scrub);
  return {
    v: ACTION_RECORD_VERSION,
    id: facts.id,
    at: facts.at,
    duration_ms: 0,
    user_id: facts.userId,
    agent: { caller: 'conduit', name: call.agentName.slice(0, NAME_MAX), self_declared: false },
    chat_id: call.chat.id,
    chat_name: chatName === null ? null : chatName.slice(0, TEXT_MAX),
    provider: call.provider,
    tool: call.tool.slice(0, NAME_MAX),
    request: call.tool.slice(0, NAME_MAX),
    tool_class: call.toolClass,
    vault: { id: call.vault.id.slice(0, TEXT_MAX), name: call.vault.name.slice(0, TEXT_MAX), kind: facts.vaultKind },
    asset: call.target === null ? null : { id: null, name: call.target.slice(0, TEXT_MAX), session_id: null },
    summary: null,
    result: 'denied',
    error_code: DENIED_CODE,
    approval: 'denied',
    asked: answer?.asked ?? null,
    answered_by: answer?.by ?? null,
  };
}
