/**
 * The approval check for requests from Conduit's own chats, in the main process where no provider
 * program can skip it. A request sent with a chat's session token runs only under a pass the user's
 * answer in that chat opened for this call; anything else from that token (a provider that did not
 * ask, another program holding the token) asks the user in the chat before it runs. The secret
 * typing rule and a handler's own question still apply after this check. Requests from the token of
 * a chat that ended are refused.
 */

import type { ToolClass } from '../services/ai/tool-classes.js';
import type { Answer, QuestionInput, QuestionVault, ToolCallDetail } from '../services/approval-queue.js';
import { runInChat, type ChatRef } from '../services/request-caller.js';
import type { PassedRequest } from '../services/chats/tool-call-passes.js';
import { deniedResponse, type GateConnection, type GateRequest } from './external-agent-gate.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { requestTool } from './request-classes.js';
import { noteApproval } from '../services/action-log/action-context.js';

export interface ChatGateDeps {
  readonly passes: {
    chatOf(token: unknown): ChatRef | null;
    ended(token: unknown): boolean;
    covers(token: unknown, request: PassedRequest): boolean;
  };
  readonly classOf: (request: GateRequest) => ToolClass;
  /** The vault the request reaches, as a question names it; null when none is open. */
  readonly questionVault: () => QuestionVault | null;
  /** The session or entry the request acts on, by id. */
  readonly target: (request: GateRequest) => string | null;
  readonly describe: (request: GateRequest, toolClass: ToolClass) => ToolCallDetail;
  readonly asksItself: (request: GateRequest) => boolean;
  readonly lockedResponse: () => IpcResponse;
  readonly queue: { ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer> };
}

export interface ChatGateContext {
  readonly agentName: string;
  readonly connection: GateConnection;
}

export const CHAT_ENDED_CODE = 'CHAT_ENDED';

export async function gateChatCall(
  request: GateRequest & { readonly token?: unknown },
  ctx: ChatGateContext,
  deps: ChatGateDeps,
  next: () => Promise<IpcResponse>,
): Promise<IpcResponse> {
  if (deps.passes.ended(request.token)) return errorResponse(CHAT_ENDED_CODE, 'This chat has ended, so its tools no longer run.');
  const chat = deps.passes.chatOf(request.token);
  if (chat === null) return next();
  return runInChat(chat, () => gateInChat(request, chat, ctx, deps, next));
}

async function gateInChat(
  request: GateRequest & { readonly token?: unknown },
  chat: ChatRef,
  ctx: ChatGateContext,
  deps: ChatGateDeps,
  next: () => Promise<IpcResponse>,
): Promise<IpcResponse> {
  if (deps.asksItself(request)) return next();
  const vault = deps.questionVault();
  if (vault === null) return deps.lockedResponse();
  const toolClass = deps.classOf(request);
  const passed: PassedRequest = { tool: requestTool(request.type), toolClass, vaultId: vault.id, targetId: deps.target(request) };
  if (deps.passes.covers(request.token, passed)) {
    noteApproval({ kind: 'answer', choice: 'once' });
    return next();
  }

  const detail = deps.describe(request, toolClass);
  ctx.connection.waiting?.();
  const answer = await deps.queue.ask(
    { kind: toolClass === 'always-ask' ? 'always_ask' : 'normal', vault, agent_name: ctx.agentName, detail, chat_scope: false, chat },
    ctx.connection.stopped,
  );
  if (answer.choice === 'deny') return deniedResponse(detail.tool, answer.note);
  // The user allowed it for the vault the question named; another vault may be open by now.
  if (deps.questionVault()?.id !== vault.id) return deps.lockedResponse();
  return next();
}
