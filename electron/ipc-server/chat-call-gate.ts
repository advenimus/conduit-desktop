/**
 * The approval check for requests from Conduit's own chats, in the main process where no provider
 * program can skip it. A request sent with a chat's session token runs under a pass the chat opened
 * for this call, or when the chat's approval mode or a "This asset in this chat" answer lets it;
 * anything else from that token (a provider that did not ask, another program holding the token)
 * asks the user in the chat before it runs. The secret typing rule and a handler's own question
 * still apply after this check. Requests from the token of a chat that ended, or of a chat that has no
 * approvals in this app (so nothing could ask the user), are refused.
 */

import { answerCovers } from '../services/ai/answered-risk.js';
import type { ToolClass } from '../services/ai/tool-classes.js';
import type { Answer, QuestionInput, QuestionVault, ToolCallDetail } from '../services/approval-queue.js';
import { runInChat, type Caller, type ChatRef } from '../services/request-caller.js';
import type { PassedRequest, ToolCallPass } from '../services/chats/tool-call-passes.js';
import type { ChatProvider } from '../services/chats/chat-events.js';
import type { ChatApprovals, ChatCall } from '../services/chats/chat-approvals.js';
import { deniedResponse, type GateConnection, type GateRequest } from './external-agent-gate.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { requestTool } from './request-classes.js';
import { noteApproval, noteChat } from '../services/action-log/action-context.js';

export interface ChatGateDeps {
  readonly passes: {
    chatOf(token: unknown): ChatRef | null;
    ended(token: unknown): boolean;
    coverOf(token: unknown, request: PassedRequest): ToolCallPass | null;
    providerOf(token: unknown): ChatProvider | null;
  };
  readonly classOf: (request: GateRequest) => ToolClass;
  /** The risky command the request runs, whole; null when it runs none. */
  readonly riskyText: (request: GateRequest) => string | null;
  /** What agents sent into the request's session so far, as a count. */
  readonly inputs: (request: GateRequest) => number;
  /** The vault the request reaches, as a question names it; null when none is open. */
  readonly questionVault: () => QuestionVault | null;
  /** The session or entry the request acts on, by id. */
  readonly target: (request: GateRequest) => string | null;
  /** The asset the request acts on, as assetKey names it; null when it names none. */
  readonly asset: (request: GateRequest) => string | null;
  /** Each chat's approval mode and its "This asset in this chat" answers. */
  readonly rules: Pick<ChatApprovals, 'decide' | 'coveredByAsset' | 'offersAsset' | 'allowAsset' | 'modeOf'>;
  readonly describe: (request: GateRequest, toolClass: ToolClass) => ToolCallDetail;
  readonly asksItself: (request: GateRequest) => boolean;
  readonly lockedResponse: () => IpcResponse;
  readonly queue: { ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer> };
}

export interface ChatGateContext {
  readonly caller: Caller;
  readonly agentName: string;
  readonly connection: GateConnection;
}

export const CHAT_ENDED_CODE = 'CHAT_ENDED';
export const CHAT_ENDED = 'This chat has ended, so its tools no longer run.';
export const CHAT_NOT_READY_CODE = 'CHAT_NOT_READY';

export async function gateChatCall(
  request: GateRequest & { readonly token?: unknown },
  ctx: ChatGateContext,
  deps: ChatGateDeps,
  next: () => Promise<IpcResponse>,
): Promise<IpcResponse> {
  if (deps.passes.ended(request.token)) return errorResponse(CHAT_ENDED_CODE, CHAT_ENDED);
  const chat = deps.passes.chatOf(request.token);
  if (chat === null) {
    if (ctx.caller === 'conduit') return errorResponse(CHAT_NOT_READY_CODE, "This chat can't ask the user about its tools, so they don't run.");
    return next();
  }
  noteChat({ ...chat, provider: deps.passes.providerOf(request.token) });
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
  const passed: PassedRequest = { tool: requestTool(request.type), toolClass, vaultId: vault.id, targetId: deps.target(request), riskyText: deps.riskyText(request), inputs: deps.inputs(request) };
  const pass = deps.passes.coverOf(request.token, passed);
  if (pass) {
    noteApproval(pass.allowedBy ?? { kind: 'answer', choice: 'once' });
    return next();
  }
  const call: ChatCall = { toolClass, vaultId: vault.id, assetId: deps.asset(request) };
  const outcome = deps.rules.decide(chat.id, call);
  if (outcome === 'run') {
    noteApproval(deps.rules.coveredByAsset(chat.id, call) ? { kind: 'answer', choice: 'asset_in_chat' } : { kind: 'mode', mode: deps.rules.modeOf(chat.id) });
    return next();
  }

  const detail = deps.describe(request, toolClass);
  ctx.connection.waiting?.();
  const kind = outcome === 'ask_always' ? 'always_ask' : 'normal';
  const chatScope = deps.rules.offersAsset(call);
  const answer = await deps.queue.ask(
    { kind, vault, agent_name: ctx.agentName, detail, chat_scope: chatScope, chat, mode: deps.rules.modeOf(chat.id) },
    ctx.connection.stopped,
  );
  if (answer.choice === 'deny') return deniedResponse(detail.tool, answer.note);
  // The user allowed it for the vault the question named; another vault may be open by now.
  if (deps.questionVault()?.id !== vault.id) return deps.lockedResponse();
  // The answer covers only the command the question showed, in the session as it was then.
  if (!answerCovers(passed, { riskyText: deps.riskyText(request), inputs: deps.inputs(request) })) return gateInChat(request, chat, ctx, deps, next);
  if (answer.choice === 'asset_in_chat' && call.assetId !== null && call.toolClass !== 'always-ask') {
    deps.rules.allowAsset(chat.id, { vaultId: vault.id, assetId: call.assetId, toolClass: call.toolClass });
  }
  return next();
}
