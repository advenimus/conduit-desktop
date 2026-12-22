/**
 * The external agent approval mode, applied to every request from an external agent and from a
 * terminal chat. Chats Conduit runs itself pass through; their approvals are decided in the chat.
 */

import { answerCovers } from '../services/ai/answered-risk.js';
import { decideToolCall, type ApprovalMode } from '../services/ai/approval-mode.js';
import type { ToolClass } from '../services/ai/tool-classes.js';
import type { Answer, QuestionInput, QuestionVault, ToolCallDetail } from '../services/approval-queue.js';
import type { Caller } from '../services/request-caller.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { noteApproval } from '../services/action-log/action-context.js';

export interface GateRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

export interface ExternalAgentGateDeps {
  readonly mode: () => ApprovalMode;
  readonly openVault: () => QuestionVault | null;
  readonly lockedResponse: () => IpcResponse;
  readonly classOf: (request: GateRequest) => ToolClass;
  /** The risky command the request runs, whole; null when it runs none. */
  readonly riskyText: (request: GateRequest) => string | null;
  /** What agents sent into the request's session so far, as a count. */
  readonly inputs: (request: GateRequest) => number;
  readonly describe: (request: GateRequest, toolClass: ToolClass) => ToolCallDetail;
  /** The request's handler asks its own always-ask question (revealing a secret), so the gate does not ask twice. */
  readonly asksItself: (request: GateRequest) => boolean;
  readonly queue: { ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer> };
}

/** The socket connection the request came in on. */
export interface GateConnection {
  /** Fires when the agent disconnects. */
  readonly stopped?: AbortSignal;
  /** Tells the agent its call waits for the user, so it stops timing the call. */
  readonly waiting?: () => void;
}

export interface GateContext {
  readonly caller: Caller;
  readonly agentName: string;
  readonly connection: GateConnection;
}

export async function gateExternalAgentCall(
  request: GateRequest,
  ctx: GateContext,
  deps: ExternalAgentGateDeps,
  next: () => Promise<IpcResponse>,
): Promise<IpcResponse> {
  if (ctx.caller === 'conduit') return next();
  const toolClass = deps.classOf(request);
  const checked = { riskyText: deps.riskyText(request), inputs: deps.inputs(request) };
  const vault = deps.openVault();
  const mode = deps.mode();
  const outcome = decideToolCall({ mode, toolClass, vaultOpen: vault !== null, covered: false });
  if (outcome === 'run') {
    noteApproval({ kind: 'mode', mode });
    return next();
  }
  if (outcome === 'refuse') return deps.lockedResponse();
  if (outcome === 'ask_always' && deps.asksItself(request)) return next();

  const detail = deps.describe(request, toolClass);
  ctx.connection.waiting?.();
  const answer = await deps.queue.ask(
    {
      kind: outcome === 'ask_always' ? 'always_ask' : 'normal',
      vault: vault as QuestionVault,
      agent_name: ctx.agentName,
      detail,
      chat_scope: false,
    },
    ctx.connection.stopped,
  );
  if (answer.choice === 'deny') return deniedResponse(detail.tool, answer.note);
  // The user allowed it for the vault the question named; another vault may be open by now.
  if (deps.openVault()?.id !== (vault as QuestionVault).id) return deps.lockedResponse();
  // The answer covers only the command the question showed, in the session as it was then.
  if (!answerCovers(checked, { riskyText: deps.riskyText(request), inputs: deps.inputs(request) })) return gateExternalAgentCall(request, ctx, deps, next);
  return next();
}

export const APPROVAL_DENIED_CODE = 'APPROVAL_DENIED';

/** What the agent is told when the user denies its call. */
export function deniedMessage(tool: string, note: string | null): string {
  const said = note ? ` Their note: ${note}.` : '';
  return `The user did not allow this action (${tool}).${said} Do not try it another way; ask the user what to do.`;
}

export function deniedResponse(tool: string, note: string | null): IpcResponse {
  return errorResponse(APPROVAL_DENIED_CODE, deniedMessage(tool, note));
}
