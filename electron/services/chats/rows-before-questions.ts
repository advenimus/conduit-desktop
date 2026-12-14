// A Claude chat's events in the order the chat shows them: a tool call's row, then its question, then
// how the question ended. The Agent SDK hands Claude's permission request to the chat the moment it
// reads it, while the assistant message that holds the call waits in the message stream until the
// chat reads it, so a question can reach the chat before its row. Its events wait here for the row,
// for a short while at most: the question itself is asked through the approval queue either way.

import type { ChatEvent } from './chat-events.js';

/** How long a question's events wait for its row before they go out as they came. */
export const ROW_WAIT_MS = 2000;

type QuestionEvent = Extract<ChatEvent, { type: 'question' | 'question_answered' | 'question_taken_down' }>;

function aboutACall(event: ChatEvent): event is QuestionEvent {
  return event.type === 'question' || event.type === 'question_answered' || event.type === 'question_taken_down';
}

export class RowsBeforeQuestions {
  /** Calls whose events go out as they come: the row is in the chat, or the wait for it ran out. */
  private readonly through = new Set<string>();
  /** Question events about calls with no row yet, in the order they came. */
  private waiting: QuestionEvent[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private ended = false;

  constructor(
    private readonly emit: (event: ChatEvent) => void,
    private readonly waitMs = ROW_WAIT_MS,
  ) {}

  /** An event from the message stream; a tool call row lets out the question events that wait for it. */
  stream(event: ChatEvent): void {
    this.emit(event);
    if (event.type === 'tool_call') this.letOut(event.id);
  }

  /** An event from the tool approval: one about a call whose row is not in the chat yet waits for it. */
  approval(event: ChatEvent): void {
    if (this.ended || !aboutACall(event) || this.through.has(event.id)) {
      this.emit(event);
      return;
    }
    this.waiting.push(event);
    if (!this.timers.has(event.id)) this.timers.set(event.id, setTimeout(() => this.letOut(event.id), this.waitMs));
  }

  /** The message stream ended: no row comes anymore, so every waiting event goes out as it came. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    const due = this.waiting;
    this.waiting = [];
    for (const e of due) this.emit(e);
  }

  private letOut(id: string): void {
    this.through.add(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const due = this.waiting.filter((e) => e.id === id);
    if (due.length === 0) return;
    this.waiting = this.waiting.filter((e) => e.id !== id);
    for (const e of due) this.emit(e);
  }
}
