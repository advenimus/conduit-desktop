/**
 * Agent activity written out as CSV or JSON, in the view's words (activity-words.ts). Records hold no
 * secret values (action-redaction.ts scrubs their text before they are kept), so an export holds none either.
 */

import type { ActivityItem } from './action-log-query.js';
import { answeredByLabel, approvalLabel } from './activity-words.js';

export type ExportFormat = 'csv' | 'json';

export const EXPORT_COLUMNS = [
  'time', 'agent', 'caller', 'chat', 'provider', 'kind', 'tool', 'action', 'vault', 'asset', 'outcome', 'approval', 'answered_by', 'error_code', 'duration_ms', 'id',
] as const;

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
    approvalLabel(item.approval),
    answeredByLabel(item.answered_by),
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
