/**
 * What a saved chat keeps of an event: every text in it with the secret values of the open vaults
 * replaced (the way agent output is scrubbed) and inline !!secret!! values masked. Unlike the agent
 * activity log, a chat keeps the text itself, since the chat is the conversation; text that cannot
 * be checked is withheld rather than saved as it came.
 */

import { maskSecrets } from '../secrets/inline-secrets.js';
import type { Scrub } from '../action-log/action-redaction.js';
import type { ChatEvent, ChatImage } from './chat-events.js';
import { keptImage } from './chat-images.js';

export const WITHHELD = '[not saved: could not be checked for secrets]';

/**
 * Name the event, pair a tool call with its result and its question, say how a question went, and tie
 * a rewind marker to its message and a message to the waiting ones it was; never text the agent or the user wrote.
 */
const KEPT_KEYS = new Set(['type', 'id', 'kind', 'choice', 'reason', 'messageId', 'waitingIds', 'by']);

function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)]));
  }
  return value;
}

/** Pictures hold no text to scrub; only checked pictures are kept. */
const IMAGES_KEY = 'images';

function mapEvent(event: ChatEvent, change: (text: string) => string, picture: (raw: unknown) => ChatImage[]): ChatEvent {
  return Object.fromEntries(
    Object.entries(event).map(([k, v]) => [k, k === IMAGES_KEY ? picture(v) : KEPT_KEYS.has(k) ? v : mapStrings(v, change)]),
  ) as ChatEvent;
}

const checkedImages = (raw: unknown): ChatImage[] => (Array.isArray(raw) ? raw.flatMap((image) => keptImage(image) ?? []) : []);
const goneImages = (raw: unknown): ChatImage[] => (Array.isArray(raw) ? raw.map(() => ({ kind: 'removed', reason: 'gone' })) : []);

/**
 * `scrub` is null when no vault is open to scrub with. Pictures are kept as they came: what they show
 * cannot be scrubbed, which the user is told. When the text cannot be checked, they are not kept either.
 */
export function redactChatEvent(event: ChatEvent, scrub: Scrub | null): ChatEvent {
  try {
    return mapEvent(event, (text) => (scrub ? scrub(maskSecrets(text)) : maskSecrets(text)), checkedImages);
  } catch (err) {
    console.warn('[chats] could not check a chat event for secrets; its text is not saved', { name: err instanceof Error ? err.name : 'Error' });
    return mapEvent(event, () => WITHHELD, goneImages);
  }
}
