/**
 * How the Agent activity view sorts a record: what kind of action it was, how it ended, whether the
 * user was asked, and the text a search looks in.
 */

import type { ActionRecord } from './action-record.js';

export type ActivityKind = 'tool' | 'secret' | 'memory' | 'schedule' | 'phone';
export type ActivityOutcome = 'allowed' | 'denied' | 'blocked' | 'failed';

export const ACTIVITY_KINDS: readonly ActivityKind[] = ['tool', 'secret', 'memory', 'schedule', 'phone'];
export const ACTIVITY_OUTCOMES: readonly ActivityOutcome[] = ['allowed', 'denied', 'blocked', 'failed'];

/** A record names its request by type (CredentialGet) or, for a chat's denied call, by its tool (credential_read). */
function named(record: ActionRecord, requestPrefixes: readonly string[], toolPrefixes: readonly string[]): boolean {
  return requestPrefixes.some((p) => record.request.startsWith(p)) || toolPrefixes.some((p) => record.tool.startsWith(p));
}

function ownKind(record: ActionRecord): ActivityKind {
  if (record.agent.caller === 'remote') return 'phone';
  const secretAsked = record.asked?.about === 'reveal' || record.asked?.about === 'type_secret';
  if (secretAsked || named(record, ['Credential', 'Secret'], ['credential_', 'secret_'])) return 'secret';
  if (named(record, ['Memory'], ['memory_'])) return 'memory';
  if (named(record, ['ScheduledChat'], ['scheduled_chat_'])) return 'schedule';
  return 'tool';
}

/** `scheduledRun`: the chat that sent it was started by a schedule. */
export function kindsOf(record: ActionRecord, scheduledRun: boolean): ActivityKind[] {
  const own = ownKind(record);
  return scheduledRun && own !== 'schedule' && own !== 'phone' ? [own, 'schedule'] : [own];
}

export function outcomeOf(record: ActionRecord): ActivityOutcome {
  if (record.result === 'ran') return 'allowed';
  if (record.result === 'refused') return 'blocked';
  return record.result;
}

/** The user was asked before it ran (or before they said no). */
export function wasAsked(record: ActionRecord): boolean {
  return record.asked !== null || record.approval === 'denied';
}

/** Lowercased. `chatTitle`: the chat's title now, for a record that names only the chat's id. */
export function searchText(record: ActionRecord, chatTitle: string | null): string {
  return [
    record.tool, record.request, record.summary, record.asset?.name, record.vault?.name, record.agent.name,
    record.chat_name ?? chatTitle, record.provider, record.error_code,
  ].filter((part): part is string => typeof part === 'string' && part !== '').join(' ').toLowerCase();
}
