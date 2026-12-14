// A Claude chat's events in the order the chat shows them: a tool call's row, then its question, then
// how the question ended. The Agent SDK hands Claude's permission request to the chat the moment it
// reads it, while the assistant message that holds the call waits in the message stream until the
// chat reads it, so a question can reach the chat before its row. Its events wait here for the row.

import type { ChatEvent } from './chat-events.js';

type QuestionEvent = Extract<ChatEvent, { type: 'question' | 'question_answered' | 'question_taken_down' }>;

function aboutACall(event: ChatEvent): event is QuestionEvent {
  return event.type === 'question' || event.type === 'question_answered' || event.type === 'question_taken_down';
}

export class RowsBeforeQuestions {
  private readonly rows = new Set<string>();
  /** Question events about calls with no row yet, in the order they came. */
  private waiting: QuestionEvent[] = [];
  private ended = false;

  constructor(private readonly emit: (event: ChatEvent) => void) {}

  /** An event from the message stream; a tool call row lets out the question events that wait for it. */
  stream(event: ChatEvent): void {
    this.emit(event);
    if (event.type !== 'tool_call') return;
    this.rows.add(event.id);
    const due = this.waiting.filter((e) => e.id === event.id);
    if (due.length === 0) return;
    this.waiting = this.waiting.filter((e) => e.id !== event.id);
    for (const e of due) this.emit(e);
  }

  /** An event from the tool approval: one about a call whose row is not in the chat yet waits for it. */
  approval(event: ChatEvent): void {
    if (this.ended || !aboutACall(event) || this.rows.has(event.id)) this.emit(event);
    else this.waiting.push(event);
  }

  /** The message stream ended: no row comes anymore, so every waiting event goes out as it came. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    const due = this.waiting;
    this.waiting = [];
    for (const e of due) this.emit(e);
  }
}
