// A Codex chat's tool approvals, put to the same chat approval as a Claude chat's: Codex asks before
// every call of Conduit's tools, and the chat's mode, its "This asset in this chat" answers or the user
// decide. The question waits with no timer; it goes away when Codex stops waiting (the turn was
// stopped), when the turn ends, or when the chat or its app-server ends. The question and the pass
// the answer opens carry the id of Codex's tool call item, so the call's card and its result match.

import { CONDUIT_SERVER } from '../../chats/chat-tool-approval.js';
import type { QuestionTakenDown } from '../../chats/chat-events.js';
import type { ServerRequestAnswer } from './codex-server-requests.js';
import { matchToolCall, readToolApproval, toolCallReply, type RunningToolCall } from './codex-tool-requests.js';

type Params = Record<string, unknown>;

/** The chat approval a Codex chat answers through (ChatToolApproval). */
export interface ChatApprover {
  /** `rowless`: no tool call item in the chat matches the question, so it has no row to open on. */
  canUseTool(toolName: string, input: Params, options: { signal: AbortSignal; toolUseID: string; requestId: string; rowless?: boolean }): Promise<{ behavior: string } | null>;
  toolResult(toolUseId: string): void;
  turnEnded(): void;
  end(reason: Exclude<QuestionTakenDown, 'agent_stopped'>): void;
}

export class CodexToolApproval {
  /** Conduit tool calls Codex started and has not finished, by item id. */
  private readonly running = new Map<string, RunningToolCall>();
  /** Calls a question was already asked about. */
  private readonly asked = new Set<string>();
  /** Questions still waiting, by Codex's request id. */
  private readonly waiting = new Map<string, AbortController>();

  /** `serverName`: the name Conduit's server has in this thread; null when none is attached. */
  constructor(
    private readonly approval: ChatApprover,
    private readonly serverName: string | null,
  ) {}

  /** Follows the thread's notifications: which tool calls run, which questions Codex gave up on, when a turn ends. */
  notification(method: string, params: Params): void {
    const item = params.item as Params | null | undefined;
    if ((method === 'item/started' || method === 'item/completed') && item?.type === 'mcpToolCall') {
      const id = String(item.id);
      if (method === 'item/started') {
        this.running.set(id, { id, server: String(item.server), tool: String(item.tool), input: item.arguments ?? {} });
        return;
      }
      this.running.delete(id);
      this.approval.toolResult(id);
    } else if (method === 'serverRequest/resolved') {
      this.waiting.get(String(params.requestId))?.abort();
    } else if (method === 'turn/completed') {
      this.stopWaiting();
      this.running.clear();
      this.asked.clear();
      this.approval.turnEnded();
    }
  }

  /** Answers a tool approval Codex sent with request id `requestId`. */
  async answer(params: Params, requestId: number | string): Promise<ServerRequestAnswer> {
    const call = readToolApproval(params, this.serverName);
    if (call.kind === 'refused') return { reply: toolCallReply(false), notice: call.notice };
    const matched = matchToolCall([...this.running.values()], this.asked, String(params.serverName), call.tool, call.input);
    const id = matched ?? `codex-request-${requestId}`;
    this.asked.add(id);
    const stop = new AbortController();
    const key = String(requestId);
    this.waiting.set(key, stop);
    try {
      const result = await this.approval.canUseTool(`mcp__${CONDUIT_SERVER}__${call.tool}`, call.input, { signal: stop.signal, toolUseID: id, requestId: key, ...(matched === null ? { rowless: true } : {}) });
      return { reply: toolCallReply(result?.behavior === 'allow'), notice: null };
    } finally {
      this.waiting.delete(key);
    }
  }

  /** The chat closed or its app-server stopped: waiting questions go away and nothing more runs. */
  end(reason: Exclude<QuestionTakenDown, 'agent_stopped'>): void {
    this.approval.end(reason);
    this.stopWaiting();
  }

  private stopWaiting(): void {
    for (const stop of this.waiting.values()) stop.abort();
  }
}
