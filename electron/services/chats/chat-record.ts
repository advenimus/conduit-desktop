// What one saved chat holds, line by line: a header naming the chat, its provider and the account
// that started it, then every chat event in the order it came. Read back only after checking each
// line's shape, so a line from an older or newer build is skipped instead of breaking the chat.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import { chatLines, type AgentLine } from './chat-lines.js';
import { usableEffort, type ChatEffort } from './chat-effort.js';

export interface SavedChatHeader {
  readonly chatId: string;
  readonly provider: ChatProvider;
  /** The signed-in account that started the chat; null in local mode. */
  readonly ownerId: string | null;
  readonly createdAt: number;
}

export type ChatLine = { readonly k: 'h'; readonly header: SavedChatHeader } | { readonly k: 'e'; readonly at: number; readonly event: ChatEvent };

/** Every event type, so a type added to ChatEvent must be added here before it can be saved and read. */
const EVENT_TYPES: Record<ChatEvent['type'], true> = {
  user_message: true,
  text_delta: true,
  thinking: true,
  // The agent's thinking text, scrubbed the way reply text is.
  thinking_delta: true,
  tool_call: true,
  tool_result: true,
  turn_ended: true,
  sign_in: true,
  model: true,
  effort: true,
  notice: true,
  ended: true,
  question: true,
  question_answered: true,
  question_taken_down: true,
  // A question with no tool call row, answered: its card's title (scrubbed like any text), the answer and who gave it.
  question_receipt: true,
  rewound: true,
  switched_back: true,
  // The provider's conversation id (a Codex thread) and model: not secret, and what Continue resumes.
  conversation: true,
  approval_mode: true,
  asset_allowed: true,
  // Vault ids and names: not secret, and what a continued chat may reach.
  vault_reach: true,
  // Only that memory was off for the chat: not secret.
  memory_off: true,
  // The scheduled chat a run belongs to, by id, and its run time: not secret.
  scheduled_run: true,
  // The vault a lock paused the chat for, by id, name and file, and its session names: not secret.
  paused: true,
  // Counts of memories and vaults: not secret.
  memories_loaded: true,
  // A memory's text and vault, kept so Undo works after a restart; the saved chat is sealed.
  memory_changed: true,
  memory_undone: true,
  memory_kept: true,
  // The card's id and the answer: not secret.
  memory_home_offered: true,
  memory_home_answered: true,
  continued: true,
};

/** Longer than any provider's conversation id. */
const CONVERSATION_ID_MAX = 200;

/** A conversation a line names, when its shape is usable; null otherwise. */
export function usableConversation(line: AgentLine): { conversationId: string; model: string | null; effort?: ChatEffort } | null {
  if (!line.conversation) return null;
  const { id, model, effort } = line.conversation;
  if (typeof id !== 'string' || id === '' || id.length > CONVERSATION_ID_MAX) return null;
  if (model !== null && typeof model !== 'string') return null;
  const level = usableEffort(effort);
  return { conversationId: id, model, ...(level ? { effort: level } : {}) };
}

/**
 * Where a saved chat continues: the conversation of the line the agent remembers now (after a rewind,
 * the one named after it), or null when that line named none usable.
 */
export function resumePoint(events: readonly ChatEvent[]): { conversationId: string; model: string | null; effort?: ChatEffort } | null {
  return usableConversation(chatLines(events).current);
}

const PROVIDERS: Record<ChatProvider, true> = { claude: true, codex: true };

/** Chat ids name files, so only the shape the chat host makes is accepted. */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isChatId(value: unknown): value is string {
  return typeof value === 'string' && CHAT_ID.test(value);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseHeader(raw: unknown): SavedChatHeader | null {
  if (!isObject(raw)) return null;
  const { chatId, provider, ownerId, createdAt } = raw;
  if (!isChatId(chatId) || !Object.hasOwn(PROVIDERS, provider as string)) return null;
  if (ownerId !== null && typeof ownerId !== 'string') return null;
  if (typeof createdAt !== 'number') return null;
  return { chatId, provider: provider as ChatProvider, ownerId, createdAt };
}

function parseEvent(raw: unknown): ChatEvent | null {
  return isObject(raw) && typeof raw.type === 'string' && Object.hasOwn(EVENT_TYPES, raw.type) ? (raw as ChatEvent) : null;
}

export function parseChatLine(text: string): ChatLine | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  if (raw.k === 'h') {
    const header = parseHeader(raw.header);
    return header && { k: 'h', header };
  }
  if (raw.k === 'e' && typeof raw.at === 'number') {
    const event = parseEvent(raw.event);
    return event && { k: 'e', at: raw.at, event };
  }
  return null;
}

/** A chat is seen only by the account that started it; local-mode chats only in local mode. */
export function canSee(header: SavedChatHeader, viewerId: string | null): boolean {
  return header.ownerId === viewerId;
}
