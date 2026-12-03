// What a saved chat was doing when its record ends. A chat whose record ends in the middle of a
// reply, or with a question waiting, was working when Conduit closed (a quit or a crash): it shows
// paused, and nothing carries on until the user continues it. Pure, like chat-events, so both sides
// share it.

import { applyChatEvents, newTranscript, type AgentBlock, type ChatEvent } from './chat-events.js';
import { bareToolName, openedSessionId } from './chat-sessions.js';

/** A question that was waiting when the chat paused, as it was asked. */
export type PausedQuestion = Omit<Extract<ChatEvent, { type: 'question' }>, 'type'>;

/** A session the chat had opened; it closed with the app. */
export interface PausedSession {
  readonly id: string;
  /** The asset, when the question about the call named it. */
  readonly name: string | null;
}

export interface PausedChat {
  /** Questions still waiting in the reply that was running, oldest first: they are asked again. */
  readonly questions: readonly PausedQuestion[];
  readonly sessions: readonly PausedSession[];
}

/** Events that happen only while a reply runs. */
const IN_REPLY: ReadonlySet<ChatEvent['type']> = new Set([
  'user_message',
  'text_delta',
  'thinking',
  'tool_call',
  'tool_result',
  'question',
  'question_answered',
  'question_taken_down',
]);

/** Events after which no reply runs. */
const REPLY_OVER: ReadonlySet<ChatEvent['type']> = new Set(['turn_ended', 'ended', 'rewound', 'switched_back']);

/** Where the reply running at the end of the record starts; -1 when none was running. */
function runningReplyStart(events: readonly ChatEvent[]): number {
  let working = false;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const type = events[i].type;
    if (REPLY_OVER.has(type)) return working ? i + 1 : -1;
    if (IN_REPLY.has(type)) working = true;
  }
  return working ? 0 : -1;
}

/** The record ends while a reply was running: the last thing that tells is part of a reply. */
export function workingAtEnd(events: readonly ChatEvent[]): boolean {
  return runningReplyStart(events) !== -1;
}

function openQuestions(reply: readonly ChatEvent[]): PausedQuestion[] {
  const settled = new Set(reply.flatMap((e) => (e.type === 'question_answered' || e.type === 'question_taken_down' ? [e.id] : [])));
  return reply.flatMap((e) => {
    if (e.type !== 'question' || settled.has(e.id)) return [];
    const { type: _type, ...question } = e;
    return [question];
  });
}

type ToolBlock = Extract<AgentBlock, { kind: 'tool' }>;

/** The id of the session a finished close call closed, or null. */
function closedSessionId(block: ToolBlock): string | null {
  if (bareToolName(block.name) !== 'connection_close' || block.status !== 'done') return null;
  const id = block.input !== null && typeof block.input === 'object' ? (block.input as Record<string, unknown>).connection_id : undefined;
  return typeof id === 'string' ? id : null;
}

function openSessions(events: readonly ChatEvent[]): PausedSession[] {
  const tools = applyChatEvents(newTranscript('claude'), events).messages.flatMap((m) =>
    m.role === 'agent' ? m.blocks.filter((b): b is ToolBlock => b.kind === 'tool') : [],
  );
  const closed = new Set(tools.map(closedSessionId));
  return tools.flatMap((block) => {
    const id = openedSessionId(block);
    return id === null || closed.has(id) ? [] : [{ id, name: block.asked?.target ?? null }];
  });
}

/** What a chat that was working when its record ends says; null for a chat that was not. */
export function pausedChat(events: readonly ChatEvent[]): PausedChat | null {
  const start = runningReplyStart(events);
  if (start === -1) return null;
  return { questions: openQuestions(events.slice(start)), sessions: openSessions(events) };
}
