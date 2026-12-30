// What a saved chat was doing when its record ends. A chat whose record ends in the middle of a
// reply, or with a question waiting, was working when Conduit closed (a quit or a crash): it shows
// paused, and nothing carries on until the user continues it. A chat a vault lock paused waits the
// same way, until the user sends again. Pure, like chat-events, so both sides share it.

import { applyChatEvents, newTranscript, type AgentBlock, type ChatEvent, type PausedVault, type VaultLockCause } from './chat-events.js';
import { bareToolName, openedSessionId } from './chat-sessions.js';

/** A question that was waiting when the chat paused, as it was asked. */
export type PausedQuestion = Omit<Extract<ChatEvent, { type: 'question' }>, 'type'>;

/** A session the chat had opened; it closed with the app. */
export interface PausedSession {
  readonly id: string;
  /** The asset, when the question about the call named it. */
  readonly name: string | null;
}

/** The vault lock that paused a chat. */
export interface VaultPause {
  readonly vault: PausedVault;
  readonly cause: VaultLockCause;
}

export interface PausedChat {
  /** Questions still waiting in the reply that was running, oldest first: they are asked again. */
  readonly questions: readonly PausedQuestion[];
  /** The sessions that closed: all it had open after a restart, those in the locked vault after a lock. */
  readonly sessions: readonly PausedSession[];
  /** Present when a vault lock paused the chat rather than Conduit closing. */
  readonly lock?: VaultPause;
}

const CAUSES: ReadonlySet<string> = new Set<VaultLockCause>(['locked', 'open_elsewhere', 'not_owner', 'update_required']);

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

function readVault(raw: unknown): PausedVault | null {
  const v = raw as Record<string, unknown> | null;
  if (typeof v !== 'object' || v === null || !isText(v.id) || typeof v.name !== 'string') return null;
  if (v.kind !== 'personal' && v.kind !== 'team') return null;
  if (v.path !== null && typeof v.path !== 'string') return null;
  return { id: v.id, name: v.name, kind: v.kind, path: v.path };
}

function readClosed(raw: unknown): PausedSession[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s: { id?: unknown; name?: unknown } | null) =>
    typeof s === 'object' && s !== null && isText(s.id) && typeof s.name === 'string' ? [{ id: s.id, name: s.name }] : [],
  );
}

/** The vault lock that paused the chat, when no message was sent after it; read from disk, so checked. */
function lockPauseAtEnd(events: readonly ChatEvent[]): { pause: VaultPause; closed: PausedSession[] } | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.type === 'user_message' && !event.midReply) return null;
    if (event.type !== 'paused') continue;
    const vault = readVault(event.vault);
    if (vault === null) return null;
    const cause = CAUSES.has(event.cause) ? event.cause : 'locked';
    return { pause: { vault, cause }, closed: readClosed(event.closed) };
  }
  return null;
}

/** Events that happen only while a reply runs. */
const IN_REPLY: ReadonlySet<ChatEvent['type']> = new Set([
  'user_message',
  'text_delta',
  'thinking',
  'thinking_delta',
  'tool_call',
  'tool_result',
  'question',
  'question_answered',
  'question_taken_down',
  'question_receipt',
]);

/** Events after which no reply runs. */
const REPLY_OVER: ReadonlySet<ChatEvent['type']> = new Set(['turn_ended', 'ended', 'rewound', 'switched_back']);

/** Where the reply running at the end of the record starts; -1 when none was running. */
function runningReplyStart(events: readonly ChatEvent[]): number {
  let working = false;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    const { type } = event;
    // One found read as its chat opened again is told after the reply it was read in.
    if (event.type === 'user_message' && event.midReply) continue;
    if (REPLY_OVER.has(type)) return working ? i + 1 : -1;
    if (IN_REPLY.has(type)) working = true;
  }
  return working ? 0 : -1;
}

/** The record ends while a reply was running (the last thing that tells is part of a reply), or paused by a vault lock. */
export function workingAtEnd(events: readonly ChatEvent[]): boolean {
  return runningReplyStart(events) !== -1 || lockPauseAtEnd(events) !== null;
}

/** Whether the last reply ended in an error, or the provider went away with a message; null when no reply ended in these events. */
export function endedInError(events: readonly ChatEvent[]): boolean | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.type === 'turn_ended') return event.outcome === 'error';
    if (event.type === 'ended' && event.message) return true;
  }
  return null;
}

function openQuestions(reply: readonly ChatEvent[]): PausedQuestion[] {
  // A question that went away only because its chat closed was never answered.
  const settled = new Set(reply.flatMap((e) => (e.type === 'question_answered' || (e.type === 'question_taken_down' && e.reason !== 'chat_closed') ? [e.id] : [])));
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
  // Its questions were taken down with the lock; none is asked again.
  const locked = lockPauseAtEnd(events);
  if (locked !== null) return { questions: [], sessions: locked.closed, lock: locked.pause };
  const start = runningReplyStart(events);
  if (start === -1) return null;
  return { questions: openQuestions(events.slice(start)), sessions: openSessions(events) };
}
