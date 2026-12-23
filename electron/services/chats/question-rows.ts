// Where a waiting question shows in its chat: on the tool call row it is about, which opens into the
// question, or, when there is no such row, as a card at the end of the chat. Pure, shared with a
// paired phone through the vectors in electron/services/remote/__vectors__/remote-approval-rows.json.

import type { AgentBlock, ChatMessage } from './chat-events.js';

/** The part of a waiting question that ties it to a row. */
export interface RowTie {
  readonly tool_call_id?: string | null;
}

type ToolBlock = Extract<AgentBlock, { kind: 'tool' }>;

function shownTools(messages: readonly ChatMessage[]): ToolBlock[] {
  return messages.flatMap((m) => (m.role === 'agent' ? m.blocks.filter((b): b is ToolBlock => b.kind === 'tool') : []));
}

/**
 * The id of the row the question opens on: the shown tool call with the question's `tool_call_id`
 * (a question asked again after a restart opens on the row of the call it asked about first). Null
 * when the question names no call, or the row is not in the chat (yet: a row can arrive a moment
 * after its question; the card shows until it does).
 */
export function questionRow(messages: readonly ChatMessage[], question: RowTie): string | null {
  const id = question.tool_call_id;
  if (!id) return null;
  return shownTools(messages).some((b) => b.id === id) ? id : null;
}
