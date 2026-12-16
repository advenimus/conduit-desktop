/**
 * A paired phone's request as an action log record: the phone named as who acted, with the chat it
 * named. The request is a known request type or a short checked name (host-link.ts). A question the
 * phone answered is recorded with the choice, as the asking agent's own record has it.
 */

import { ACTION_RECORD_VERSION, NAME_MAX, type ActionRecord, type RecordedApproval } from '../action-log/action-record.js';
import type { RemoteActionEntry } from './host-link.js';

const UNNAMED = 'Paired phone';

function approvalOf(entry: RemoteActionEntry): RecordedApproval {
  if (entry.answer !== undefined) return entry.answer === 'deny' ? 'denied' : entry.answer;
  return entry.result === 'refused' ? 'not_asked' : 'none_needed';
}

export function remoteActionRecord(entry: RemoteActionEntry, facts: { id: string; userId: string | null }): ActionRecord {
  return {
    v: ACTION_RECORD_VERSION,
    id: facts.id,
    at: entry.at,
    duration_ms: entry.durationMs,
    user_id: facts.userId,
    agent: { caller: 'remote', name: (entry.remoteName ?? UNNAMED).slice(0, NAME_MAX), self_declared: false },
    chat_id: entry.chatId,
    tool: entry.request.slice(0, NAME_MAX),
    request: entry.request.slice(0, NAME_MAX),
    tool_class: null,
    vault: null,
    asset: null,
    summary: null,
    result: entry.result,
    error_code: entry.errorCode,
    approval: approvalOf(entry),
    chat_name: null,
    provider: null,
    asked: null,
    answered_by: null,
  };
}
