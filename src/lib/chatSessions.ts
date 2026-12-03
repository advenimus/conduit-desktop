import type { AgentBlock } from "./chatEvents";

/** Conduit tools that open a session, and the result field that names it. */
const OPENING_TOOLS: Readonly<Record<string, "id" | "session_id">> = {
  connection_open: "id",
  connection_open_entry: "id",
  local_shell_create: "session_id",
};

/** Claude names a tool mcp__<server>__<tool>; Codex uses the bare tool name. */
function toolName(name: string): string {
  const qualified = /^mcp__conduit__(.+)$/.exec(name);
  return qualified ? qualified[1] : name;
}

/** How many open sessions a chat owns. */
export function chatSessionCount(sessions: readonly { readonly openedBy: { readonly kind: string; readonly chatId?: string } }[], chatId: string): number {
  return sessions.filter((s) => s.openedBy.kind === "chat" && s.openedBy.chatId === chatId).length;
}

/** The session a finished tool call opened, or null for any other call. */
export function openedSessionId(block: Extract<AgentBlock, { kind: "tool" }>): string | null {
  const field = OPENING_TOOLS[toolName(block.name)];
  if (!field || block.status !== "done" || !block.output) return null;
  let result: unknown;
  try {
    result = JSON.parse(block.output);
  } catch {
    return null;
  }
  const id = result && typeof result === "object" ? (result as Record<string, unknown>)[field] : undefined;
  return typeof id === "string" && id.length > 0 ? id : null;
}
