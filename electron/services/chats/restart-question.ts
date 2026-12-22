/**
 * Asks again a question that was waiting when Conduit closed. Neither provider asks it again after
 * its process ended, so Conduit asks from its own record: the saved tool and input, described afresh
 * and decided by the chat's rules as they are now, in the same approval queue as any question. The
 * answer is recorded under the old call and carried for the agent's call again, so it is not asked
 * twice. A call the rules would now run is not asked; one that cannot run now is not asked either,
 * and the agent is told why.
 */

import { deniedMessage } from '../../ipc-server/external-agent-gate.js';
import type { ChatRef } from '../request-caller.js';
import type { ChatApprovals, ChatCall } from './chat-approvals.js';
import type { ChatEvent } from './chat-events.js';
import type { PausedQuestion } from './chat-pause.js';
import { NO_VAULT, type ChatToolApprovalDeps } from './chat-tool-approval.js';
import type { RestartAnswers } from './restart-answers.js';
import { collectApprovals } from '../action-log/action-context.js';

export interface AskAgainDeps extends Pick<ChatToolApprovalDeps, 'describe' | 'agentName'> {
  readonly queue: Pick<ChatToolApprovalDeps['queue'], 'ask'>;
  readonly rules: Pick<ChatApprovals, 'decide' | 'offersAsset' | 'allowAsset' | 'modeOf'>;
  readonly restart: Pick<RestartAnswers, 'carry'>;
}

/** What became of a question asked again: what the agent is told. `message` says why it was denied or cannot run. */
export interface AskedAgain {
  readonly question: PausedQuestion;
  readonly result: 'allowed' | 'denied' | 'cannot';
  readonly message: string | null;
}

const NOT_AN_INPUT = 'Conduit could not read what the call was given.';

const isInput = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Asks `question` again; null when the chat closed before the user answered. */
export async function askAgain(
  deps: AskAgainDeps,
  chat: ChatRef,
  question: PausedQuestion,
  emit: (event: ChatEvent) => void,
  stopped: AbortSignal,
): Promise<AskedAgain | null> {
  const { id, tool, input } = question;
  const notAsked = (result: AskedAgain['result'], message: string | null): AskedAgain => {
    emit({ type: 'question_taken_down', id, reason: 'process_ended' });
    return { question, result, message };
  };
  if (!isInput(input)) return notAsked('cannot', NOT_AN_INPUT);
  const call = deps.describe(tool, input);
  if (call.kind === 'refused') return notAsked('cannot', call.message);
  if (call.vault === null) return notAsked('cannot', NO_VAULT);
  const { vault } = call;
  const asked: ChatCall = { toolClass: call.toolClass, vaultId: vault.id, assetId: call.assetId };
  const outcome = deps.rules.decide(chat.id, asked);
  if (outcome === 'run') return notAsked('allowed', null);
  const kind = outcome === 'ask_always' ? 'always_ask' : 'normal';

  const asking = collectApprovals(() => deps.queue.ask(
    { kind, vault, agent_name: deps.agentName, detail: call.detail, chat_scope: deps.rules.offersAsset(asked), chat, mode: deps.rules.modeOf(chat.id), tool_call_id: id },
    stopped,
  ));
  const answer = await asking.result;
  const noted = asking.notes.at(-1);
  const by = noted?.kind === 'answer' ? noted.by : undefined;
  if (stopped.aborted) {
    emit({ type: 'question_taken_down', id, reason: 'chat_closed' });
    return null;
  }
  emit({ type: 'question_answered', id, choice: answer.choice, note: answer.choice === 'deny' ? answer.note : null, ...(by ? { by } : {}) });
  if (answer.choice === 'asset_in_chat' && asked.assetId !== null && asked.toolClass !== 'always-ask') {
    deps.rules.allowAsset(chat.id, { vaultId: vault.id, assetId: asked.assetId, toolClass: asked.toolClass });
  }
  deps.restart.carry(chat.id, { tool, input, vaultId: vault.id, kind, riskyText: call.riskyText }, answer);
  if (answer.choice === 'deny') return { question, result: 'denied', message: deniedMessage(tool, answer.note) };
  return { question, result: 'allowed', message: null };
}
