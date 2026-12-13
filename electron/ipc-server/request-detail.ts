/**
 * What an approval question says about an external agent's call: the tool, the session or entry
 * it acts on, and the command, text or address in the agent's own words. Secret refs stay refs:
 * the question is asked before any ref is resolved.
 */

import type { ToolClass } from '../services/ai/tool-classes.js';
import type { ToolCallDetail } from '../services/approval-queue.js';
import { requestTool } from './request-classes.js';

/** The longest summary a short view (the tray, a phone list) may show whole. */
export const SUMMARY_MAX = 300;

export interface DetailLookups {
  sessionName(sessionId: string): string | null;
  entryName(entryId: string): string | null;
}

type Payload = Record<string, unknown>;

const SESSION_FIELDS = ['session_id', 'connection_id'] as const;
const ENTRY_FIELDS = ['entry_id', 'id', 'credential_id', 'secret_id', 'article_id'] as const;
const TEXT_FIELDS = ['command', 'text', 'url', 'code', 'query', 'name'] as const;
const KEY_BYTES = new Set(['TerminalSendKeys', 'TerminalWrite']);

const utf8 = new TextDecoder('utf-8', { fatal: true });

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function firstOf(payload: Payload, fields: readonly string[]): string | null {
  for (const field of fields) {
    const value = str(payload[field]);
    if (value !== null) return value;
  }
  return null;
}

export type RequestTarget = { readonly kind: 'session' | 'entry'; readonly id: string };

/** The session or entry a request acts on, by id. */
export function requestTarget(type: string, payload: Payload): RequestTarget | null {
  const sessionId = type === 'ConnectionClose' ? str(payload.id) : firstOf(payload, SESSION_FIELDS);
  if (sessionId !== null) return { kind: 'session', id: sessionId };
  const entryId = firstOf(payload, ENTRY_FIELDS);
  return entryId === null ? null : { kind: 'entry', id: entryId };
}

/** The id of what a request acts on, as a pass names it: its session or entry, or the scheduled chat it changes. */
export function requestTargetId(type: string, payload: Payload): string | null {
  return requestTarget(type, payload)?.id ?? str(payload.scheduled_chat_id);
}

function targetOf(type: string, payload: Payload, names: DetailLookups): string | null {
  const target = requestTarget(type, payload);
  if (target === null) return null;
  return target.kind === 'session' ? names.sessionName(target.id) : names.entryName(target.id);
}

function keysOf(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  try {
    return str(utf8.decode(Uint8Array.from(data as number[])));
  } catch {
    return null;
  }
}

/** The command, text or address in the agent's own words, uncut. */
export function requestSummary(type: string, payload: Payload): string | null {
  if (KEY_BYTES.has(type)) return keysOf(payload.data);
  if (type === 'ConnectionOpen') {
    const port = typeof payload.port === 'number' ? `:${payload.port}` : '';
    return `${str(payload.connection_type) ?? ''} ${str(payload.host) ?? ''}${port}`.trim() || null;
  }
  if (type === 'WebSessionFillInput') return `${str(payload.selector) ?? ''}: ${str(payload.value) ?? ''}`;
  return firstOf(payload, TEXT_FIELDS);
}

/** Whether a short view has to cut the summary. */
export function summaryCut(summary: string | null): boolean {
  return summary !== null && summary.length > SUMMARY_MAX;
}

export function describeRequest(
  request: { type: string; payload?: Payload },
  toolClass: ToolClass,
  names: DetailLookups,
): ToolCallDetail {
  const payload = request.payload ?? {};
  const summary = requestSummary(request.type, payload);
  return {
    type: 'tool_call',
    tool: requestTool(request.type) ?? request.type,
    tool_class: toolClass,
    target: targetOf(request.type, payload, names),
    summary,
    summary_cut: summaryCut(summary),
  };
}
