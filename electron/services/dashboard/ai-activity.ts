/**
 * Recent agent tool calls for Home's AI activity card, from the agent activity log
 * (services/action-log). Only the tool name, outcome, time, duration and id-shaped entry and
 * session ids leave the main process.
 */

import type { ActionRecord, ActionResult } from '../action-log/action-record.js';
import type { AiActivityItem, AiActivityOutcome, AiActivityResponse } from './dashboard-dto.js';

const TOOL_RE = /^[a-z0-9_]{1,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const OUTCOMES: Readonly<Record<ActionResult, AiActivityOutcome>> = {
  ran: 'success',
  failed: 'error',
  denied: 'access_denied',
  refused: 'access_denied',
};

const idOrNull = (v: string | null | undefined): string | null => (v && ID_RE.test(v) ? v : null);

export function aiActivityItemOf(record: ActionRecord): AiActivityItem | null {
  if (!TOOL_RE.test(record.tool)) return null;
  return {
    at: new Date(record.at).toISOString(),
    tool: record.tool,
    outcome: OUTCOMES[record.result],
    durationMs: record.duration_ms,
    entryId: idOrNull(record.asset?.id),
    sessionId: idOrNull(record.asset?.session_id),
  };
}

/** `records` newest first, already limited to what the viewer may see. */
export function aiActivityFrom(records: readonly ActionRecord[]): AiActivityResponse {
  const items = records.map(aiActivityItemOf).filter((i): i is AiActivityItem => i !== null);
  return { items, logFound: records.length > 0 };
}
