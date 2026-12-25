/**
 * The tool approval callback of one Claude chat. A call of a Conduit tool runs, or asks the user in
 * the approval queue, as the chat's approval mode and its "This asset in this chat" answers decide;
 * a question waits, with no timer, for the answer: the wait is held here, never in a hook, because a
 * hook past its timeout blocks the call. A call that runs gets a pass for that one call in the main
 * process. "This asset in this chat" also adds to the chat's rules. Deny goes back to the agent with
 * the user's note. The offered "always allow" rule is never returned: it would write a settings
 * file into the chat's folder.
 */

import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { riskyTurns, type Turn } from '../ai/risky-turns.js';
import type { ToolClass } from '../ai/tool-classes.js';
import type { Answer, QuestionInput, QuestionVault, ToolCallDetail } from '../approval-queue.js';
import type { ChatRef } from '../request-caller.js';
import { deniedMessage } from '../../ipc-server/external-agent-gate.js';
import type { PassBook } from './tool-call-passes.js';
import type { ChatEvent, ChatProvider, QuestionTakenDown } from './chat-events.js';
import type { ChatApprovals, ChatCall } from './chat-approvals.js';
import type { RestartAnswers } from './restart-answers.js';
import { collectApprovals } from '../action-log/action-context.js';
import type { NotedApproval } from '../action-log/action-record.js';

/** A call the user denied in a chat: it never reaches the main process, so the chat logs it. */
export interface DeniedChatCall {
  readonly chat: ChatRef;
  readonly provider: ChatProvider | null;
  readonly agentName: string;
  readonly tool: string;
  readonly toolClass: ToolClass;
  readonly vault: QuestionVault;
  /** The session or entry the call acts on, by its name and id. */
  readonly target: string | null;
  readonly targetId: string | null;
  readonly answer: NotedApproval;
}

/** The MCP server name Claude sees; its tools read mcp__conduit__<tool>. */
export const CONDUIT_SERVER = 'conduit';
const TOOL_PREFIX = `mcp__${CONDUIT_SERVER}__`;

/** What a question about one call says, or why the call cannot run at all. */
export type DescribedCall =
  | {
      readonly kind: 'ask';
      readonly toolClass: ToolClass;
      /** The vault the call reaches; null when no vault is open. */
      readonly vault: QuestionVault | null;
      readonly targetId: string | null;
      /** The asset the call acts on, as assetKey names it; null when it names none. */
      readonly assetId: string | null;
      /** The risky command the call runs, whole; absent or null when it runs none. */
      readonly riskyText?: string | null;
      /** What agents had sent into its session by then, as a count. */
      readonly inputs?: number;
      /** What stands for the open session the call acts in; absent or null when it names none. */
      readonly session?: object | null;
      /** The id of the open session the call acts in; absent or null when it only reads, or names none. */
      readonly actsIn?: string | null;
      readonly detail: ToolCallDetail;
    }
  | { readonly kind: 'refused'; readonly message: string };

export interface ChatToolApprovalDeps {
  readonly chat: () => ChatRef;
  readonly agentName: string;
  describe(tool: string, input: Record<string, unknown>): DescribedCall;
  /** The call's handler asks the user itself before it acts (revealing a secret), so the chat does not ask twice. */
  asksItself(tool: string, input: Record<string, unknown>): boolean;
  readonly queue: {
    ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer>;
    denyForChat(chatId: string, note: string | null): void;
  };
  readonly passes: PassBook;
  /** The chat's approval mode and its "This asset in this chat" answers. */
  readonly rules: Pick<ChatApprovals, 'decide' | 'offersAsset' | 'allowAsset' | 'modeOf'> & Partial<Pick<ChatApprovals, 'coveredByAsset'>>;
  /** Writes a denied call to the agent activity log. */
  readonly logDenied?: (call: DeniedChatCall) => void;
  /** Records the chat's questions in its events, so a saved chat can ask them again after a restart. */
  readonly emit?: (event: ChatEvent) => void;
  /** Answers the user gave after a restart, each covering the agent's next same call once. */
  readonly restart?: Pick<RestartAnswers, 'take' | 'drop'>;
}

export const NO_VAULT = "No vault is open in Conduit. Conduit's tools can be used only while a vault is open; ask the user to open one.";
const CHAT_ENDED = 'This chat has ended.';

/** The SDK's callback; a Codex chat also says when no tool call item matches the question (`rowless`). */
type ChatCanUseTool = (
  toolName: Parameters<CanUseTool>[0],
  input: Parameters<CanUseTool>[1],
  options: Parameters<CanUseTool>[2] & { readonly rowless?: boolean },
) => ReturnType<CanUseTool>;

const deny = (message: string): PermissionResult => ({ behavior: 'deny', message });

function conduitTool(toolName: string, server: { name: string } | undefined): string | null {
  if (!toolName.startsWith(TOOL_PREFIX)) return null;
  if (server !== undefined && server.name !== CONDUIT_SERVER) return null;
  return toolName.slice(TOOL_PREFIX.length) || null;
}

export class ChatToolApproval {
  private readonly stop = new AbortController();
  private endedBy: QuestionTakenDown = 'chat_closed';
  /** The turn each risky call holds until it has run, by tool use id. */
  private readonly turns = new Map<string, Turn>();

  constructor(private readonly deps: ChatToolApprovalDeps) {}

  readonly canUseTool: ChatCanUseTool = async (toolName, input, options) => {
    const tool = conduitTool(toolName, options.mcpServer);
    if (tool === null) return deny("Only Conduit's tools can be used in this chat.");
    if (this.stop.signal.aborted) return deny(CHAT_ENDED);
    if (this.deps.asksItself(tool, input)) return { behavior: 'allow', updatedInput: input };

    const first = this.deps.describe(tool, input);
    if (first.kind === 'refused' || !first.riskyText || !first.session) return this.decide(tool, first, input, options);
    const stopped = AbortSignal.any([options.signal, this.stop.signal]);
    const turn = await riskyTurns.take(first.session, { chatId: this.deps.chat().id, stopped });
    this.turns.set(options.toolUseID, turn);
    let result: PermissionResult | null = null;
    try {
      // What went out while it waited may have changed what the call runs.
      result = this.stop.signal.aborted ? deny(CHAT_ENDED) : await this.decide(tool, this.deps.describe(tool, input), input, options);
      return result;
    } finally {
      if (result?.behavior === 'allow') turn.awaitCall();
      else this.endTurn(options.toolUseID);
    }
  };

  private async decide(tool: string, call: DescribedCall, input: Record<string, unknown>, options: Parameters<ChatCanUseTool>[2]): Promise<PermissionResult> {
    if (call.kind === 'refused') return deny(call.message);
    const { vault } = call;
    if (vault === null) return deny(NO_VAULT);
    const chatId = this.deps.chat().id;
    const id = options.toolUseID;
    const rowless = options.rowless === true;
    const asked: ChatCall = { toolClass: call.toolClass, vaultId: vault.id, assetId: call.assetId };
    const pass = { toolUseId: id, tool, vaultId: vault.id, targetId: call.targetId, riskyText: call.riskyText ?? null, inputs: call.inputs };
    const outcome = this.deps.rules.decide(chatId, asked);
    if (outcome === 'run') {
      const allowedBy: NotedApproval = this.deps.rules.coveredByAsset?.(chatId, asked)
        ? { kind: 'answer', choice: 'asset_in_chat' }
        : { kind: 'mode', mode: this.deps.rules.modeOf(chatId) };
      this.deps.passes.open({ ...pass, allowedBy });
      return { behavior: 'allow', updatedInput: input };
    }
    const kind = outcome === 'ask_always' ? 'always_ask' : 'normal';
    this.deps.emit?.({ type: 'question', id, tool, input, kind, vault, detail: call.detail });

    const carried = this.deps.restart?.take(chatId, { tool, input, vaultId: vault.id, kind, riskyText: call.riskyText }) ?? null;
    const asking = carried ? null : collectApprovals(() => this.deps.queue.ask(
      {
        kind,
        vault,
        agent_name: this.deps.agentName,
        detail: call.detail,
        chat_scope: this.deps.rules.offersAsset(asked),
        chat: this.deps.chat(),
        acting_session: call.actsIn ?? null,
        mode: this.deps.rules.modeOf(chatId),
        ...(rowless ? {} : { tool_call_id: id }),
      },
      AbortSignal.any([options.signal, this.stop.signal]),
    ));
    const answer = carried ?? (await (asking as NonNullable<typeof asking>).result);
    const allowedBy: NotedApproval = asking?.notes.at(-1) ?? { kind: 'answer', choice: answer.choice };
    if (this.stop.signal.aborted) {
      this.deps.emit?.({ type: 'question_taken_down', id, reason: this.endedBy });
      return deny(CHAT_ENDED);
    }
    const denied = (): void =>
      this.deps.logDenied?.({ chat: this.deps.chat(), provider: this.deps.passes.provider ?? null, agentName: this.deps.agentName, tool, toolClass: call.toolClass, vault, target: call.detail.target, targetId: call.targetId, answer: allowedBy });
    if (answer.choice === 'deny' && options.signal.aborted) {
      this.deps.emit?.({ type: 'question_taken_down', id, reason: 'agent_stopped' });
      denied();
      return deny(deniedMessage(tool, answer.note));
    }
    const by = allowedBy.kind === 'answer' ? allowedBy.by : undefined;
    this.deps.emit?.({ type: 'question_answered', id, choice: answer.choice, note: answer.choice === 'deny' ? answer.note : null, ...(by ? { by } : {}) });
    if (answer.choice === 'deny') {
      denied();
      return deny(deniedMessage(tool, answer.note));
    }
    if (answer.choice === 'asset_in_chat' && asked.assetId !== null && asked.toolClass !== 'always-ask') {
      this.deps.rules.allowAsset(chatId, { vaultId: vault.id, assetId: asked.assetId, toolClass: asked.toolClass });
    }
    this.deps.passes.open({ ...pass, allowedBy });
    return { behavior: 'allow', updatedInput: input };
  }

  private endTurn(toolUseId: string): void {
    this.turns.get(toolUseId)?.end();
    this.turns.delete(toolUseId);
  }

  private endTurns(): void {
    for (const toolUseId of [...this.turns.keys()]) this.endTurn(toolUseId);
  }

  /** The call's result arrived: its pass and its turn end. */
  toolResult(toolUseId: string): void {
    this.deps.passes.close(toolUseId);
    this.endTurn(toolUseId);
  }

  turnEnded(): void {
    this.deps.passes.closeAll();
    this.endTurns();
    this.deps.restart?.drop(this.deps.chat().id);
  }

  /** The chat closed or its Claude process ended: its questions go away and nothing more runs. */
  end(reason: Exclude<QuestionTakenDown, 'agent_stopped'>): void {
    if (this.stop.signal.aborted) return;
    this.endedBy = reason;
    this.stop.abort();
    this.deps.passes.release();
    this.endTurns();
    this.deps.restart?.drop(this.deps.chat().id);
    this.deps.queue.denyForChat(this.deps.chat().id, CHAT_ENDED);
  }
}
