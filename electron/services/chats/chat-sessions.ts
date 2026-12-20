// Which session a chat's tool call opened, read from the call's result. Pure, so both sides share it.

import type { AgentBlock } from './chat-events.js';

/** Conduit tools that open a session, and the result field that names it. */
const OPENING_TOOLS: Readonly<Record<string, 'id' | 'session_id'>> = {
  connection_open: 'id',
  connection_open_entry: 'id',
  local_shell_create: 'session_id',
};

/** Claude names a tool mcp__<server>__<tool>; Codex uses the bare tool name. */
export function bareToolName(name: string): string {
  const qualified = /^mcp__conduit__(.+)$/.exec(name);
  return qualified ? qualified[1] : name;
}

/** The session a finished tool call opened, or null for any other call. */
export function openedSessionId(block: Extract<AgentBlock, { kind: 'tool' }>): string | null {
  const field = OPENING_TOOLS[bareToolName(block.name)];
  if (!field || block.status !== 'done' || !block.output) return null;
  let result: unknown;
  try {
    result = JSON.parse(block.output);
  } catch {
    return null;
  }
  const id = result && typeof result === 'object' ? (result as Record<string, unknown>)[field] : undefined;
  return typeof id === 'string' && id.length > 0 ? id : null;
}
