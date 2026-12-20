// What rewinding a chat to before one of the user's messages changes and what stays done, worked out
// in the main process from the transcript it keeps of each chat. Rewind only changes what the agent
// remembers, so every call that may have changed something is listed for the user before it happens.

import type { AgentBlock, ChatMessage, ChatTranscript } from './chat-events.js';
import { shownMessageIndex } from './chat-rewind.js';
import { bareToolName, openedSessionId } from './chat-sessions.js';
import { toolCallClass } from '../ai/tool-classes.js';

type ToolBlock = Extract<AgentBlock, { kind: 'tool' }>;

/** A call after the rewind point that may have changed something on a server, desktop, website or vault. */
export interface StaysDone {
  readonly id: string;
  /** Conduit's tool name. */
  readonly tool: string;
  /** The asset by name, when the question about the call named it. */
  readonly target: string | null;
  /** The action in the agent's words, when the question about the call gave it. */
  readonly summary: string | null;
  /** cut_off (running, while a reply still runs): the call had not finished, so it may have run. */
  readonly outcome: ToolBlock['status'];
}

/** What rewinding to before one of the user's messages changes, and what it does not. */
export interface RewindPlan {
  /** The message's text, back in the box after the rewind. */
  readonly text: string;
  /** The user's messages that become hidden, this one included. */
  readonly messages: number;
  /** Rewind only changes what the agent remembers: everything here stays done. */
  readonly staysDone: readonly StaysDone[];
  /** The sessions opened after the point, in order. */
  readonly sessions: readonly string[];
}

/** The calls in the messages, not those already hidden behind a marker. */
const toolsOf = (messages: readonly ChatMessage[]): ToolBlock[] =>
  messages.flatMap((m) => (m.role === 'agent' ? m.blocks.filter((b): b is ToolBlock => b.kind === 'tool') : []));

function classOf(block: ToolBlock): string {
  if (block.asked) return block.asked.toolClass;
  const input = block.input !== null && typeof block.input === 'object' ? (block.input as Record<string, unknown>) : {};
  return toolCallClass(bareToolName(block.name), input);
}

/** A call counts unless it only looked, or the user refused it, or its question went away before it ran. */
const mayHaveChanged = (block: ToolBlock): boolean => !block.refused && classOf(block) !== 'look';

/** null when the message is not shown, so there is nothing to go back to. */
export function rewindPlan(t: ChatTranscript, messageId: string): RewindPlan | null {
  const at = shownMessageIndex(t, messageId);
  if (at === -1) return null;
  const hidden = t.messages.slice(at);
  const tools = toolsOf(hidden);
  return {
    text: (hidden[0] as Extract<ChatMessage, { role: 'user' }>).text,
    messages: hidden.filter((m) => m.role === 'user').length,
    staysDone: tools.filter(mayHaveChanged).map((b) => ({
      id: b.id,
      tool: bareToolName(b.name),
      target: b.asked?.target ?? null,
      summary: b.asked?.summary ?? null,
      outcome: b.status,
    })),
    sessions: tools.map(openedSessionId).filter((id): id is string => id !== null),
  };
}
