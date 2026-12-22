/**
 * Answers the user gave, after a restart, to questions that were waiting when Conduit closed. The
 * provider does not ask again, so Conduit asks from its own record, then tells the agent the answer;
 * the agent then calls the tool again under a new call id. That one call is covered by the answer
 * already given, so the user is not asked twice. An answer covers the same tool on the same input,
 * in the same vault, asked the same way, in the same chat, once, and a risky command only while its
 * text is the one the question showed; the chat drops what is left when the reply ends or the chat closes.
 */

import type { Answer } from '../approval-queue.js';
import type { QuestionKind } from './chat-events.js';

export interface RestartCall {
  readonly tool: string;
  readonly input: unknown;
  readonly vaultId: string;
  readonly kind: QuestionKind;
  /** The risky command the call runs, whole: a saved command's text is in its entry, not in `input`. Absent or null: it runs none. */
  readonly riskyText?: string | null;
}

interface Carried {
  readonly key: string;
  readonly answer: Answer;
}

/** The value as JSON with every object's keys in order, so two equal inputs read the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const fields = Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const keyOf = (call: RestartCall): string => canonical([call.tool, call.vaultId, call.kind, call.input, call.riskyText]);

export class RestartAnswers {
  private readonly chats = new Map<string, Carried[]>();

  carry(chatId: string, call: RestartCall, answer: Answer): void {
    this.chats.set(chatId, [...(this.chats.get(chatId) ?? []), { key: keyOf(call), answer }]);
  }

  /** The answer that covers this call, used up by taking it; null when none does. */
  take(chatId: string, call: RestartCall): Answer | null {
    const carried = this.chats.get(chatId) ?? [];
    const key = keyOf(call);
    const at = carried.findIndex((c) => c.key === key);
    if (at === -1) return null;
    this.chats.set(chatId, carried.filter((_, i) => i !== at));
    return carried[at].answer;
  }

  drop(chatId: string): void {
    this.chats.delete(chatId);
  }
}

export const restartAnswers = new RestartAnswers();
