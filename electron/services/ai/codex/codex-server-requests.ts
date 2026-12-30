// How a Codex chat answers the requests Codex sends it, other than the tool approvals its chat rules
// answer: file changes, commands and extra access are never allowed in a Conduit chat, and a tool call
// in a chat with no rules to answer it is said no to. Anything else gets an error, so a chat never
// waits on an answer that never comes. No answer is ever an "always" choice.

export type ServerRequestReply =
  | { result: Record<string, unknown> }
  | { error: { code: number; message: string } };

export interface ServerRequestAnswer {
  reply: ServerRequestReply;
  /** What to tell the user in the chat, or null. */
  notice: string | null;
}

const METHOD_NOT_FOUND = -32601;

function toolName(params: Record<string, unknown>): string | null {
  const meta = params._meta;
  if (meta === null || typeof meta !== 'object') return null;
  const name = (meta as Record<string, unknown>).tool_name;
  return typeof name === 'string' && name !== '' ? name : null;
}

export function answerServerRequest(method: string, params: Record<string, unknown>): ServerRequestAnswer {
  switch (method) {
    case 'mcpServer/elicitation/request': {
      const name = toolName(params);
      const tool = name === null ? 'a tool' : `the tool "${name}"`;
      return {
        reply: { result: { action: 'decline', content: null, _meta: null } },
        notice: `Codex asked to use ${tool}. Conduit cannot ask you about tool calls in this chat, so it said no.`,
      };
    }
    case 'item/fileChange/requestApproval':
      return {
        reply: { result: { decision: 'decline' } },
        notice: 'Codex asked to change files on this computer. Conduit chats never change files, so it said no.',
      };
    case 'item/commandExecution/requestApproval':
      return {
        reply: { result: { decision: 'decline' } },
        notice: 'Codex asked to run a command on this computer. Conduit chats never run commands here, so it said no.',
      };
    case 'item/permissions/requestApproval':
      return {
        reply: { result: { permissions: {}, scope: 'turn' } },
        notice: 'Codex asked for more access on this computer. Conduit chats never give it more, so it said no.',
      };
    default:
      return { reply: { error: { code: METHOD_NOT_FOUND, message: `Conduit does not answer "${method}"` } }, notice: null };
  }
}
