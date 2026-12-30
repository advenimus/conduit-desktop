// The lines of a chat: what the agent remembers now, and what each hidden part remembers, with the
// provider conversation each one is on. Folded from the chat's events in the order they were saved,
// so a chat read back after a restart knows where to continue and where each hidden part lives.
// Pure, like chat-events.

import type { ChatEvent } from './chat-events.js';

/** One of the user's messages on a line; `id` is null for a message the provider gave no id. */
export interface LineMessage {
  readonly id: string | null;
  readonly text: string;
  /** The agent read it during a reply: it is part of that turn, not one of its own. */
  readonly midReply?: true;
}

export interface AgentLine {
  /** The provider conversation the line is on, as its latest `conversation` event named it; null before one is named. */
  readonly conversation: { readonly id: unknown; readonly model: unknown; readonly effort?: unknown } | null;
  readonly messages: readonly LineMessage[];
}

export interface ChatLines {
  readonly current: AgentLine;
  /** The line each hidden part keeps, by the part's id. */
  readonly hidden: ReadonlyMap<string, AgentLine>;
}

export const NO_LINES: ChatLines = { current: { conversation: null, messages: [] }, hidden: new Map() };

export function applyLineEvent(lines: ChatLines, event: ChatEvent): ChatLines {
  const { current, hidden } = lines;
  switch (event.type) {
    case 'conversation':
      return { current: { ...current, conversation: { id: event.id, model: event.model, ...(event.effort ? { effort: event.effort } : {}) } }, hidden };
    case 'user_message':
      return { current: { ...current, messages: [...current.messages, { id: event.id ?? null, text: event.text, ...(event.midReply ? { midReply: true as const } : {}) }] }, hidden };
    case 'rewound': {
      const at = current.messages.findIndex((m) => m.id === event.messageId);
      if (at === -1) return lines;
      // The conversation of the line in front is named again once the provider has one.
      return { current: { conversation: null, messages: current.messages.slice(0, at) }, hidden: new Map(hidden).set(event.id, current) };
    }
    case 'switched_back': {
      const line = hidden.get(event.id);
      if (!line) return lines;
      return { current: line, hidden: new Map(hidden).set(event.id, current) };
    }
    default:
      return lines;
  }
}

export function chatLines(events: readonly ChatEvent[]): ChatLines {
  return events.reduce(applyLineEvent, NO_LINES);
}
