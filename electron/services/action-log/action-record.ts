/**
 * One record of an agent's request on the socket: who sent it, what it did and where, how it
 * ended and what allowed it. Built from facts gathered by the logger; never holds a response,
 * an error message or a value the request carried, except the redacted summary.
 */

import { requestTool } from '../../ipc-server/request-classes.js';
import type { ApprovalMode } from '../ai/approval-mode.js';
import type { ChatProvider } from '../chats/chat-events.js';
import type { ToolClass } from '../ai/tool-classes.js';
import type { Choice } from '../approval-queue.js';
import type { Caller } from '../request-caller.js';

export const ACTION_RECORD_VERSION = 1;
const NAME_MAX = 64;
const TEXT_MAX = 400;

export type ActionResult = 'ran' | 'denied' | 'failed' | 'refused';

/** Who acted: an agent on the socket (its Caller), or 'remote', a phone paired to this computer. */
export type RecordCaller = Caller | 'remote';

export type RecordedApproval =
  | 'none_needed'
  | 'not_asked'
  | 'once'
  | 'asset_in_chat'
  | 'denied'
  | 'mode_ask'
  | 'mode_ask_for_changes'
  | 'mode_full_auto';

const RESULTS: readonly ActionResult[] = ['ran', 'denied', 'failed', 'refused'];
const APPROVALS: readonly RecordedApproval[] = [
  'none_needed', 'not_asked', 'once', 'asset_in_chat', 'denied', 'mode_ask', 'mode_ask_for_changes', 'mode_full_auto',
];
const TOOL_CLASSES: readonly ToolClass[] = ['look', 'act', 'always-ask'];
const CALLERS: readonly RecordCaller[] = ['conduit', 'terminal', 'outside', 'remote'];
const VAULT_KINDS = ['personal', 'team'] as const;

/** Codes for a request Conduit's own rules stopped before it ran. */
const REFUSED_CODES = new Set([
  'EXTERNAL_AGENTS_OFF', 'TIER_RESTRICTED', 'VAULT_LOCKED', 'SESSION_IN_USE', 'SESSION_TAKEN_OVER', 'DESTINATION_CHANGED', 'CALLER_GONE',
]);
const DENIED_CODE = 'APPROVAL_DENIED';
const THREW_CODE = 'HANDLER_ERROR';
const UNKNOWN_CODE = 'UNKNOWN';
const CODE_RE = /^[A-Z_]{1,64}$/;

export interface RecordVault {
  readonly id: string;
  readonly name: string;
  readonly kind: 'personal' | 'team';
}

export interface RecordAsset {
  /** The entry acted on, when known. */
  readonly id: string | null;
  readonly name: string | null;
  readonly session_id: string | null;
}

/** Why the user was asked: the kind of question, what it was about, and the chat's mode that asked (null outside a chat's mode). */
export interface AskedFacts {
  readonly kind: 'normal' | 'always_ask';
  readonly about: 'tool_call' | 'reveal' | 'type_secret';
  readonly mode: ApprovalMode | null;
}

/**
 * Where an answer came from: Conduit's window, a notification, a paired phone (verified: the phone's
 * key signed it, which takes Face ID, Touch ID or the passcode), or Conduit itself (a vault locked,
 * the agent stopped waiting).
 */
export interface AnswerSource {
  readonly via: 'window' | 'notice' | 'phone' | 'conduit';
  readonly phone: string | null;
  readonly verified: boolean;
  /** The pairing link the phone answered on, so that phone can tell its own answers apart. */
  readonly linkId?: string;
}

/** What let a request through, noted while it ran: a user's answer or the mode. */
export type NotedApproval =
  | { readonly kind: 'answer'; readonly choice: Choice; readonly asked?: AskedFacts; readonly by?: AnswerSource }
  | { readonly kind: 'mode'; readonly mode: ApprovalMode };

/** The chat whose agent sent a request. */
export interface NotedChat {
  readonly id: string;
  /** As noted, the chat's name; in a record's facts, scrubbed (action-redaction.ts), or null when it could not be. */
  readonly name: string | null;
  readonly provider: ChatProvider | null;
}

export interface ActionRecord {
  readonly v: typeof ACTION_RECORD_VERSION;
  readonly id: string;
  readonly at: number;
  readonly duration_ms: number;
  /** The signed-in account when it ran; null in local mode. */
  readonly user_id: string | null;
  readonly agent: { readonly caller: RecordCaller; readonly name: string | null; readonly self_declared: boolean };
  /** The chat a paired phone's request named; null for an agent's request. */
  readonly chat_id: string | null;
  readonly tool: string;
  readonly request: string;
  readonly tool_class: ToolClass | null;
  readonly vault: RecordVault | null;
  readonly asset: RecordAsset | null;
  readonly summary: string | null;
  readonly result: ActionResult;
  readonly error_code: string | null;
  readonly approval: RecordedApproval;
  readonly chat_name: string | null;
  readonly provider: ChatProvider | null;
  /** The question the user was asked before it ran; null when nothing asked. */
  readonly asked: AskedFacts | null;
  readonly answered_by: AnswerSource | null;
}

interface Response {
  readonly type: 'Success' | 'Error';
  readonly payload: unknown;
}

export interface ActionFacts {
  readonly id: string;
  readonly at: number;
  readonly durationMs: number;
  readonly userId: string | null;
  readonly caller: Caller;
  readonly agentName: string | null;
  readonly requestType: string;
  readonly toolClass: ToolClass | null;
  readonly vault: RecordVault | null;
  readonly asset: RecordAsset | null;
  /** Already redacted. */
  readonly summary: string | null;
  readonly approvals: readonly NotedApproval[];
  readonly outcome: Response | 'threw';
  readonly chat?: NotedChat | null;
}

function codeOf(payload: unknown): string {
  const code = (payload as { code?: unknown } | null)?.code;
  return typeof code === 'string' && CODE_RE.test(code) ? code : UNKNOWN_CODE;
}

function resultOf(outcome: ActionFacts['outcome']): { result: ActionResult; error_code: string | null } {
  if (outcome === 'threw') return { result: 'failed', error_code: THREW_CODE };
  if (outcome.type === 'Success') return { result: 'ran', error_code: null };
  const code = codeOf(outcome.payload);
  if (code === DENIED_CODE) return { result: 'denied', error_code: code };
  return { result: REFUSED_CODES.has(code) ? 'refused' : 'failed', error_code: code };
}

/** What let a request through, as its record names it. */
export function recordedApproval(approvals: readonly NotedApproval[], result: ActionResult): RecordedApproval {
  const last = approvals.at(-1);
  if (last === undefined) return result === 'refused' ? 'not_asked' : 'none_needed';
  if (last.kind === 'mode') return `mode_${last.mode}`;
  return last.choice === 'deny' ? 'denied' : last.choice;
}

function lastAnswer(approvals: readonly NotedApproval[]): Extract<NotedApproval, { kind: 'answer' }> | null {
  const last = approvals.at(-1);
  return last?.kind === 'answer' ? last : null;
}

export function buildActionRecord(facts: ActionFacts): ActionRecord {
  const { result, error_code } = resultOf(facts.outcome);
  const answer = lastAnswer(facts.approvals);
  const chat = facts.chat ?? null;
  return {
    v: ACTION_RECORD_VERSION,
    id: facts.id,
    at: facts.at,
    duration_ms: facts.durationMs,
    user_id: facts.userId,
    agent: { caller: facts.caller, name: facts.agentName?.slice(0, NAME_MAX) ?? null, self_declared: facts.caller === 'outside' },
    chat_id: chat?.id ?? null,
    tool: (requestTool(facts.requestType) ?? facts.requestType).slice(0, NAME_MAX),
    request: facts.requestType.slice(0, NAME_MAX),
    tool_class: facts.toolClass,
    vault: facts.vault,
    asset: facts.asset,
    summary: facts.summary,
    result,
    error_code,
    approval: recordedApproval(facts.approvals, result),
    chat_name: chat?.name ? chat.name.slice(0, TEXT_MAX) : null,
    provider: chat?.provider ?? null,
    asked: answer?.asked ?? null,
    answered_by: answer?.by ? { ...answer.by, phone: answer.by.phone?.slice(0, NAME_MAX) ?? null } : null,
  };
}

// ---------- Reading back ----------

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= TEXT_MAX;
const isTextOrNull = (v: unknown): v is string | null => v === null || isText(v);
const isTime = (v: unknown): v is number => Number.isFinite(v);
const oneOf = <T>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

function parseVault(v: unknown): RecordVault | null | undefined {
  if (v === null) return null;
  if (!isObject(v) || !isText(v.id) || !isText(v.name) || !oneOf(VAULT_KINDS, v.kind)) return undefined;
  return { id: v.id, name: v.name, kind: v.kind };
}

function parseAsset(v: unknown): RecordAsset | null | undefined {
  if (v === null) return null;
  if (!isObject(v) || !isTextOrNull(v.id) || !isTextOrNull(v.name) || !isTextOrNull(v.session_id)) return undefined;
  return { id: v.id, name: v.name, session_id: v.session_id };
}

function parseAgent(v: unknown): ActionRecord['agent'] | undefined {
  if (!isObject(v) || !oneOf(CALLERS, v.caller) || !isTextOrNull(v.name) || typeof v.self_declared !== 'boolean') return undefined;
  return { caller: v.caller, name: v.name, self_declared: v.self_declared };
}

const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];
const ASKED_KINDS = ['normal', 'always_ask'] as const;
const ASKED_ABOUT = ['tool_call', 'reveal', 'type_secret'] as const;
const MODES: readonly ApprovalMode[] = ['ask', 'ask_for_changes', 'full_auto'];
const VIAS = ['window', 'notice', 'phone', 'conduit'] as const;

/** Fields added after the first records were written read as null when absent; undefined when present but not valid. */
function optional<T>(v: unknown, parse: (v: unknown) => T | undefined): T | null | undefined {
  return v === undefined || v === null ? null : parse(v);
}

function parseAsked(v: unknown): AskedFacts | undefined {
  if (!isObject(v) || !oneOf(ASKED_KINDS, v.kind) || !oneOf(ASKED_ABOUT, v.about)) return undefined;
  if (v.mode !== null && !oneOf(MODES, v.mode)) return undefined;
  return { kind: v.kind, about: v.about, mode: v.mode as ApprovalMode | null };
}

function parseSource(v: unknown): AnswerSource | undefined {
  if (!isObject(v) || !oneOf(VIAS, v.via) || !isTextOrNull(v.phone) || typeof v.verified !== 'boolean') return undefined;
  if (v.linkId !== undefined && !isText(v.linkId)) return undefined;
  return { via: v.via, phone: v.phone, verified: v.verified, ...(v.linkId === undefined ? {} : { linkId: v.linkId }) };
}

/** A record read from storage, or null when it is not one this build wrote. */
export function parseActionRecord(raw: unknown): ActionRecord | null {
  if (!isObject(raw) || raw.v !== ACTION_RECORD_VERSION) return null;
  const vault = parseVault(raw.vault);
  const asset = parseAsset(raw.asset);
  const agent = parseAgent(raw.agent);
  const chatName = optional(raw.chat_name, (v) => (isText(v) ? v : undefined));
  const provider = optional(raw.provider, (v) => (oneOf(PROVIDERS, v) ? v : undefined));
  const asked = optional(raw.asked, parseAsked);
  const answeredBy = optional(raw.answered_by, parseSource);
  if (chatName === undefined || provider === undefined || asked === undefined || answeredBy === undefined) return null;
  const valid =
    isText(raw.id) && isTime(raw.at) && isTime(raw.duration_ms) && isTextOrNull(raw.user_id) &&
    agent !== undefined && isTextOrNull(raw.chat_id) && isText(raw.tool) && isText(raw.request) &&
    (raw.tool_class === null || oneOf(TOOL_CLASSES, raw.tool_class)) && vault !== undefined && asset !== undefined &&
    isTextOrNull(raw.summary) && oneOf(RESULTS, raw.result) && isTextOrNull(raw.error_code) && oneOf(APPROVALS, raw.approval);
  if (!valid) return null;
  return {
    v: ACTION_RECORD_VERSION,
    id: raw.id as string,
    at: raw.at as number,
    duration_ms: raw.duration_ms as number,
    user_id: raw.user_id as string | null,
    agent,
    chat_id: raw.chat_id as string | null,
    tool: raw.tool as string,
    request: raw.request as string,
    tool_class: raw.tool_class as ToolClass | null,
    vault,
    asset,
    summary: raw.summary as string | null,
    result: raw.result as ActionResult,
    error_code: raw.error_code as string | null,
    approval: raw.approval as RecordedApproval,
    chat_name: chatName,
    provider,
    asked,
    answered_by: answeredBy,
  };
}
