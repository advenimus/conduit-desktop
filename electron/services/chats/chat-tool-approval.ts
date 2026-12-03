/**
 * The tool approval callback of one Claude chat. Every call of a Conduit tool asks the user in the
 * approval queue and waits, with no timer, for the answer: the wait is held here, never in a hook,
 * because a hook past its timeout blocks the call. Once opens a pass for that one call in the main
 * process, which runs the chat's requests only under such a pass. Deny goes back to the agent with
 * the user's note. The offered "always allow" rule is never returned: it would write a settings
 * file into the chat's folder.
 */

import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { decideToolCall } from '../ai/approval-mode.js';
import type { ToolClass } from '../ai/tool-classes.js';
import type { Answer, QuestionInput, QuestionVault, ToolCallDetail } from '../approval-queue.js';
import type { ChatRef } from '../request-caller.js';
import { deniedMessage } from '../../ipc-server/external-agent-gate.js';
import type { PassBook } from './tool-call-passes.js';
import type { ChatEvent, QuestionTakenDown } from './chat-events.js';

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
  /** Records the chat's questions in its events, so a saved chat can ask them again after a restart. */
  readonly emit?: (event: ChatEvent) => void;
}

const NO_VAULT = "No vault is open in Conduit. Conduit's tools can be used only while a vault is open; ask the user to open one.";
const CHAT_ENDED = 'This chat has ended.';

const deny = (message: string): PermissionResult => ({ behavior: 'deny', message });

function conduitTool(toolName: string, server: { name: string } | undefined): string | null {
  if (!toolName.startsWith(TOOL_PREFIX)) return null;
  if (server !== undefined && server.name !== CONDUIT_SERVER) return null;
  return toolName.slice(TOOL_PREFIX.length) || null;
}

export class ChatToolApproval {
  private readonly stop = new AbortController();
  private endedBy: QuestionTakenDown = 'chat_closed';

  constructor(private readonly deps: ChatToolApprovalDeps) {}

  readonly canUseTool: CanUseTool = async (toolName, input, options) => {
    const tool = conduitTool(toolName, options.mcpServer);
    if (tool === null) return deny("Only Conduit's tools can be used in this chat.");
    if (this.stop.signal.aborted) return deny(CHAT_ENDED);
    if (this.deps.asksItself(tool, input)) return { behavior: 'allow', updatedInput: input };

    const call = this.deps.describe(tool, input);
    if (call.kind === 'refused') return deny(call.message);
    const { vault } = call;
    if (vault === null) return deny(NO_VAULT);
    // In Ask with no earlier answer to cover it, every call asks: normal, or always-ask.
    const outcome = decideToolCall({ mode: 'ask', toolClass: call.toolClass, vaultOpen: true, covered: false });
    const kind = outcome === 'ask_always' ? 'always_ask' : 'normal';
    const id = options.toolUseID;
    this.deps.emit?.({ type: 'question', id, tool, input, kind, vault, detail: call.detail });

    const answer = await this.deps.queue.ask(
      {
        kind,
        vault,
        agent_name: this.deps.agentName,
        detail: call.detail,
        chat_scope: false,
        chat: this.deps.chat(),
      },
      AbortSignal.any([options.signal, this.stop.signal]),
    );
    if (this.stop.signal.aborted) {
      this.deps.emit?.({ type: 'question_taken_down', id, reason: this.endedBy });
      return deny(CHAT_ENDED);
    }
    if (answer.choice === 'deny' && options.signal.aborted) {
      this.deps.emit?.({ type: 'question_taken_down', id, reason: 'agent_stopped' });
      return deny(deniedMessage(tool, answer.note));
    }
    this.deps.emit?.({ type: 'question_answered', id, choice: answer.choice === 'deny' ? 'deny' : 'once', note: answer.choice === 'deny' ? answer.note : null });
    if (answer.choice === 'deny') return deny(deniedMessage(tool, answer.note));
    this.deps.passes.open({ toolUseId: id, tool, vaultId: vault.id, targetId: call.targetId });
    return { behavior: 'allow', updatedInput: input };
  };

  /** The call's result arrived: its pass ends. */
  toolResult(toolUseId: string): void {
    this.deps.passes.close(toolUseId);
  }

  turnEnded(): void {
    this.deps.passes.closeAll();
  }

  /** The chat closed or its Claude process ended: its questions go away and nothing more runs. */
  end(reason: Exclude<QuestionTakenDown, 'agent_stopped'>): void {
    if (this.stop.signal.aborted) return;
    this.endedBy = reason;
    this.stop.abort();
    this.deps.passes.release();
    this.deps.queue.denyForChat(this.deps.chat().id, CHAT_ENDED);
  }
}
