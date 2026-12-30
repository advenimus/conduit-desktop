/**
 * What an approval question says about an external agent's call: the tool, the session or entry
 * it acts on, and the command, text or address in the agent's own words. Secret refs stay refs:
 * the question is asked before any ref is resolved.
 */

import type { ToolClass } from '../services/ai/tool-classes.js';
import type { ToolCallDetail } from '../services/approval-queue.js';
import { requestRisk, requestTool } from './request-classes.js';
import { EMPTY_LINE, runOf, shownText, type TypedLine } from './typed-lines.js';

/** The longest summary a short view (the tray, a phone list) may show whole. */
export const SUMMARY_MAX = 300;

export interface DetailLookups {
  sessionName(sessionId: string): string | null;
  entryName(entryId: string): string | null;
  /** The text of the saved command the request runs (savedCommandOf); absent or null when it runs none. */
  readonly savedCommand?: string | null;
  /** What was typed into the request's session and not sent yet (typed-lines.ts). Absent: nothing. */
  readonly typedBefore?: TypedLine;
  /** The keys as the agent wrote them, escapes and all; absent or null: they are read from the request's bytes. */
  readonly keys?: string | null;
}

type Payload = Record<string, unknown>;

const SESSION_FIELDS = ['session_id', 'connection_id'] as const;
/** An article comes first: a request that names one acts on it, whatever asset it names beside it. */
const ENTRY_FIELDS = ['article_id', 'entry_id', 'id', 'credential_id', 'secret_id'] as const;
const TEXT_FIELDS = ['command', 'text', 'url', 'code', 'query', 'name'] as const;
const KEY_BYTES = new Set(['TerminalSendKeys', 'TerminalWrite']);
const KEY_PRESSES = new Set(['WebSessionSendKey', 'RdpSendKey', 'VncSendKey']);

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

/** Bytes in a UTF-8 sequence that starts with `lead`; 0 for a byte no sequence starts with. */
function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 0;
}

const byteEscape = (byte: number): string => `\\x${byte.toString(16).toUpperCase().padStart(2, '0')}`;

/** The keys as text, every byte that is not part of valid UTF-8 shown as `\xHH`, so the question shows all of them. */
function keysOf(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  const bytes = Uint8Array.from(data as number[]);
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const length = sequenceLength(bytes[i]);
    let text: string | null = null;
    if (length > 0 && i + length <= bytes.length) {
      try {
        text = utf8.decode(bytes.subarray(i, i + length));
      } catch {
        text = null;
      }
    }
    if (text === null) {
      out += byteEscape(bytes[i]);
      i += 1;
    } else {
      out += text;
      i += length;
    }
  }
  return str(out);
}

/** A key press with its modifiers, as "Ctrl+Alt+Delete". */
function keyPressOf(payload: Payload): string | null {
  const key = str(payload.key);
  if (key === null) return null;
  const modifiers = Array.isArray(payload.modifiers) ? payload.modifiers.filter((m): m is string => typeof m === 'string' && m.length > 0) : [];
  const action = str(payload.action);
  const press = [...modifiers, key].join('+');
  return action && action !== 'press' ? `${press} (${action})` : press;
}

/** The command, text or address in the agent's own words, uncut. */
export function requestSummary(type: string, payload: Payload): string | null {
  if (KEY_BYTES.has(type)) return keysOf(payload.data);
  if (KEY_PRESSES.has(type)) return keyPressOf(payload);
  if (type === 'ConnectionOpen') {
    const port = typeof payload.port === 'number' ? `:${payload.port}` : '';
    return `${str(payload.connection_type) ?? ''} ${str(payload.host) ?? ''}${port}`.trim() || null;
  }
  if (type === 'WebSessionFillInput') return `${str(payload.selector) ?? ''}: ${str(payload.value) ?? ''}`;
  return firstOf(payload, TEXT_FIELDS);
}

/** Typed text with each Enter as a word, as a key press on a remote screen shows it, and what follows it on its own line. */
function withEnters(typed: string): string {
  const lines = typed.split('\r');
  const last = lines.pop();
  return [...lines.map((line) => (line === '' ? '[Enter]' : `${line} [Enter]`)), ...(last ? [last] : [])].join('\n');
}

/** What the question says is run or typed: a line typed in parts whole, and its Enter as a word. */
function shownSummary(request: { type: string; payload?: Payload }, own: string | null, typedBefore: TypedLine): string | null {
  return asShown(request, runOf(request, typedBefore) === null ? own : afterLine(request, own, typedBefore));
}

function asShown(request: { type: string }, text: string | null): string | null {
  return text !== null && KEY_BYTES.has(request.type) ? withEnters(text) : text;
}

/** `own`, the request's own words, after what was typed before it. */
function afterLine(request: { type: string }, own: string | null, typedBefore: TypedLine): string | null {
  const before = shownText(typedBefore);
  if (before === '') return own;
  if (request.type === 'TerminalExecute') return `${before}\n${own}`;
  return KEY_PRESSES.has(request.type) ? `${before} [${own}]` : `${before}${own}`;
}

/** Whether a short view has to cut the summary. */
export function summaryCut(summary: string | null): boolean {
  return summary !== null && summary.length > SUMMARY_MAX;
}

/** The text a question about a secret shows: the whole line the secret becomes part of, sent or not, with its ref in place of the value. */
export function textAroundSecret(request: { type: string; payload?: Payload }, typedBefore: TypedLine): { summary: string | null; summary_cut: boolean } {
  const summary = asShown(request, afterLine(request, requestSummary(request.type, request.payload ?? {}), typedBefore));
  return { summary, summary_cut: summaryCut(summary) };
}

export function describeRequest(
  request: { type: string; payload?: Payload },
  toolClass: ToolClass,
  names: DetailLookups,
): ToolCallDetail {
  const payload = request.payload ?? {};
  const savedCommand = names.savedCommand ?? null;
  const typedBefore = names.typedBefore ?? EMPTY_LINE;
  const summary = savedCommand ?? shownSummary(request, str(names.keys) ?? requestSummary(request.type, payload), typedBefore);
  const risk = requestRisk(request, savedCommand, typedBefore);
  return {
    type: 'tool_call',
    tool: requestTool(request.type) ?? request.type,
    tool_class: toolClass,
    target: targetOf(request.type, payload, names),
    summary,
    summary_cut: summaryCut(summary),
    ...(risk !== null && { reason: risk.reason }),
  };
}
