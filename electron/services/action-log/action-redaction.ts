/**
 * What an action record keeps of the text an agent sent. Only the text of a few request kinds is
 * kept (commands, typed text, addresses, searches); it is scrubbed the way agent output is, and
 * left out whenever it cannot be scrubbed or still looks like it could be a password or a code.
 * The name of the chat that sent a request is the user's own first message, so it is kept the way
 * saved chats keep that message: inline secrets masked, the open vaults' values scrubbed.
 */

import { maskSecrets } from '../secrets/inline-secrets.js';

export const ACTION_SUMMARY_MAX = 200;

/** Matches MIN_SCRUB_LENGTH: shorter values are not scrubbed, so they are not in doubt either. */
const LONE_WORD_MIN = 6;

const TYPED = new Set(['TerminalSendKeys', 'TerminalWrite', 'RdpType', 'VncType', 'WebSessionType']);

const KEPT = new Set([
  ...TYPED,
  'TerminalExecute',
  'WebSessionNavigate',
  'WebSessionCreate',
  'ConnectionOpen',
  'EntrySearch',
  'KbSearch',
]);

export type Scrub = (text: string) => string;

function isLoneWord(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= LONE_WORD_MIN && !/\s/.test(trimmed);
}

function cut(text: string): string {
  return text.length > ACTION_SUMMARY_MAX ? `${text.slice(0, ACTION_SUMMARY_MAX)}…` : text;
}

/** `scrub` is null when no open vault can scrub the text; the text is then left out. */
export function redactSummary(type: string, summary: string | null, scrub: Scrub | null): string | null {
  if (summary === null || scrub === null || !KEPT.has(type)) return null;
  const text = scrub(maskSecrets(summary));
  if (TYPED.has(type) && isLoneWord(text)) return null;
  return cut(text);
}

/**
 * A chat's name as a record keeps it. `scrub` gives null when no vault is open (there are no values
 * to scrub then); the name is left out when scrubbing fails.
 */
export function redactChatName(name: string, scrub: () => Scrub | null): string | null {
  try {
    const masked = maskSecrets(name);
    const withScrub = scrub();
    return withScrub ? withScrub(masked) : masked;
  } catch (err) {
    console.warn('[action-log] could not scrub a chat name; it is left out', { name: err instanceof Error ? err.name : 'Error' });
    return null;
  }
}
