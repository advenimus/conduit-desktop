// The reply of the small model that names a chat, as a title: untrusted text cut down to one short
// line, with the rules a title taken from the first message follows (no closing punctuation).

import { bareTitle } from './chat-name.js';

/** Longest title a small model's reply becomes; it is cut on a word boundary. */
export const NAMED_TITLE_MAX = 60;

const HIDDEN_CHARACTERS = /[\u0000-\u001f\u007f​-‏‪-‮⁠-⁩﻿]/g;
const LEADING_MARKER = /^(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/;
const TITLE_LABEL = /^(?:chat\s+)?title\s*:\s*/i;
const WRAPPERS: ReadonlyArray<readonly [string, string]> = [
  ['**', '**'], ['__', '__'], ['*', '*'], ['_', '_'], ['`', '`'], ['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['«', '»'],
];
const REFUSAL = /^(?:i'm sorry|i am sorry|sorry\b|i (?:can't|cannot|can not|won't|will not|am unable|'m unable)|i'm unable|i'm not able|as an ai\b)/i;
const HAS_WORD = /[\p{L}\p{N}]/u;

function unwrap(text: string): string {
  for (const [open, close] of WRAPPERS) {
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      return text.slice(open.length, text.length - close.length).trim();
    }
  }
  return text;
}

/** Strips quotes, markdown and closing punctuation from both ends until nothing more comes off. */
function stripped(text: string): string {
  let current = text;
  for (;;) {
    const next = unwrap(bareTitle(current.replace(LEADING_MARKER, '').replace(TITLE_LABEL, '')).trim());
    if (next === current) return current;
    current = next;
  }
}

function cut(text: string): string {
  if (text.length <= NAMED_TITLE_MAX) return text;
  const space = text.slice(0, NAMED_TITLE_MAX + 1).lastIndexOf(' ');
  return bareTitle(space > 0 ? text.slice(0, space) : text.slice(0, NAMED_TITLE_MAX));
}

/** The title in a small model's reply; null when there is none to use, so the chat keeps its first-message title. */
export function cleanTitle(reply: string): string | null {
  const line = reply.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
  const text = stripped(line.replace(/\s+/g, ' ').replace(HIDDEN_CHARACTERS, '').trim());
  if (!HAS_WORD.test(text) || REFUSAL.test(text.replace(/’/g, "'"))) return null;
  return cut(text);
}
