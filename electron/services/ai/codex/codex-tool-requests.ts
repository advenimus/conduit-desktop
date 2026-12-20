// What Codex asks before it runs a call of one of Conduit's tools in a chat, read strictly: only a
// tool approval about Conduit's own server in that chat is put to the chat's approval rules; anything
// else is said no to. The answer is accept or decline only, with no choice Codex would remember.

import type { ServerRequestReply } from './codex-server-requests.js';

type Params = Record<string, unknown>;

export const TOOL_APPROVAL_METHOD = 'mcpServer/elicitation/request';

export type ToolApprovalRequest = { readonly kind: 'tool'; readonly tool: string; readonly input: Params } | { readonly kind: 'refused'; readonly notice: string };

const UNKNOWN: ToolApprovalRequest = { kind: 'refused', notice: 'Codex asked to use a tool Conduit does not know, so it said no.' };

const record = (v: unknown): Params | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Params) : null);

/** `serverName`: the name Conduit's server has in the chat; null when none is attached. */
export function readToolApproval(params: Params, serverName: string | null): ToolApprovalRequest {
  if (serverName === null || params.serverName !== serverName || params.mode !== 'form') return UNKNOWN;
  const meta = record(params._meta);
  if (meta?.codex_approval_kind !== 'mcp_tool_call') return UNKNOWN;
  const tool = meta.tool_name;
  if (typeof tool !== 'string' || tool === '') return UNKNOWN;
  const raw = meta.tool_params;
  const input = raw === undefined || raw === null ? {} : record(raw);
  return input ? { kind: 'tool', tool, input } : UNKNOWN;
}

export function toolCallReply(allowed: boolean): ServerRequestReply {
  return { result: { action: allowed ? 'accept' : 'decline', content: null, _meta: null } };
}

/** A tool call Codex reported started and not yet finished. */
export interface RunningToolCall {
  readonly id: string;
  readonly server: string;
  readonly tool: string;
  readonly input: unknown;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  const obj = record(value);
  if (!obj) return value;
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, canonical(obj[k])]));
}

const sameInput = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** The id of the running call a question is about: same server, tool and input, not asked about yet; null when none. */
export function matchToolCall(running: readonly RunningToolCall[], asked: ReadonlySet<string>, server: string, tool: string, input: Params): string | null {
  return running.find((call) => !asked.has(call.id) && call.server === server && call.tool === tool && sameInput(call.input, input))?.id ?? null;
}
