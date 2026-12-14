/**
 * Agent activity written out as CSV or JSON. Records hold no secret values (action-redaction.ts
 * scrubs their text before they are kept), so an export holds none either.
 */

import type { ActivityItem } from './action-log-query.js';
import type { AnswerSource, RecordedApproval } from './action-record.js';

export type ExportFormat = 'csv' | 'json';

export const EXPORT_COLUMNS = [
  'time', 'agent', 'caller', 'chat', 'provider', 'kind', 'tool', 'action', 'vault', 'asset', 'outcome', 'approval', 'answered_by', 'error_code', 'duration_ms', 'id',
] as const;

const APPROVALS: Readonly<Record<RecordedApproval, string>> = {
  none_needed: 'No approval needed',
  not_asked: 'Not asked',
  once: 'Allowed once',
  asset_in_chat: 'Allowed for this asset in this chat',
  denied: 'Denied',
  mode_ask: 'Allowed by the Ask mode',
  mode_ask_for_changes: 'Allowed by the Ask for changes mode',
  mode_full_auto: 'Allowed by the Full auto mode',
};

const VIA: Readonly<Record<AnswerSource['via'], string>> = {
  window: 'Conduit window',
  notice: 'Notification',
  phone: 'Paired phone',
  conduit: 'Conduit',
};

function answeredBy(by: AnswerSource | null): string {
  if (!by) return '';
  if (by.via !== 'phone') return VIA[by.via];
  const name = by.phone ?? VIA.phone;
  return by.verified ? `${name} (Face ID or passcode)` : name;
}

/** Quotes a cell when it needs it, and keeps a cell that starts like a formula from running as one. */
function cell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n']/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function row(item: ActivityItem): Array<string | number | null> {
  return [
    new Date(item.at).toISOString(),
    item.agent.name,
    item.agent.caller,
    item.chat_name ?? item.chat_title,
    item.provider,
    item.kinds.join(' '),
    item.tool,
    item.summary,
    item.vault?.name ?? null,
    item.asset?.name ?? null,
    item.outcome,
    APPROVALS[item.approval],
    answeredBy(item.answered_by),
    item.error_code,
    item.duration_ms,
    item.id,
  ];
}

export function activityCsv(items: readonly ActivityItem[]): string {
  return [EXPORT_COLUMNS.join(','), ...items.map((item) => row(item).map(cell).join(','))].map((line) => `${line}\r\n`).join('');
}

export function activityJson(items: readonly ActivityItem[], now: number): string {
  return `${JSON.stringify({ exported_at: new Date(now).toISOString(), records: items }, null, 2)}\n`;
}
