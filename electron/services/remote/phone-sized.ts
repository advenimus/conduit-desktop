// What the host sends a paired phone stays under the most a phone takes in one message
// (PHONE_MESSAGE_MAX_BYTES). A chat page holds events up to PAGE_EVENTS_MAX_BYTES and pages back for
// the rest; an event larger than that alone is cut, its longest texts shortened, each ending with
// CUT_MARKER, so nothing is left out without saying so. Half the limit leaves room for the answer
// around the events.

import { PHONE_MESSAGE_MAX_BYTES } from './remote-wire.js';

export const PAGE_EVENTS_MAX_BYTES = PHONE_MESSAGE_MAX_BYTES / 2;
/** In place of a text that could not be checked for secrets. */
export const WITHHELD = '[not shown: could not be checked for secrets]';
export const CUT_MARKER = '\n\n[Cut here: the rest is too long to send to a phone. It is all in the chat on the computer.]';

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

type Path = ReadonlyArray<string | number>;

/** The path to the longest string in the value, with its length; null when it holds no string. */
function longestString(value: unknown, path: Path = []): { path: Path; length: number } | null {
  if (typeof value === 'string') return { path, length: value.length };
  if (value === null || typeof value !== 'object') return null;
  let best: { path: Path; length: number } | null = null;
  for (const [key, child] of Array.isArray(value) ? value.entries() : Object.entries(value)) {
    const found = longestString(child, [...path, key]);
    if (found && (!best || found.length > best.length)) best = found;
  }
  return best;
}

function withAt(value: unknown, path: Path, change: (text: string) => string): unknown {
  if (path.length === 0) return change(value as string);
  const [head, ...rest] = path;
  if (Array.isArray(value)) return value.map((v, i) => (i === head ? withAt(v, rest, change) : v));
  const record = value as Record<string, unknown>;
  return { ...record, [head]: withAt(record[head as string], rest, change) };
}

/** The text's first `keep` characters, never ending inside a character made of two. */
function headOf(text: string, keep: number): string {
  const end = Math.max(0, keep);
  const code = text.charCodeAt(end - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? end - 1 : end);
}

/** The event as sent to a phone: whole when it fits in `max` bytes, else with its longest texts cut and marked. */
export function phoneSized<T>(event: T, max: number = PAGE_EVENTS_MAX_BYTES): T {
  let sized: unknown = event;
  for (let excess = bytesOf(sized) - max; excess > 0; excess = bytesOf(sized) - max) {
    const longest = longestString(sized);
    if (!longest || longest.length <= CUT_MARKER.length) return { type: 'notice', text: CUT_MARKER.trim() } as T;
    // Each character dropped is at least one byte, so this many always brings the text under.
    const keep = longest.length - excess - CUT_MARKER.length;
    sized = withAt(sized, longest.path, (text) => `${headOf(text, keep)}${CUT_MARKER}`);
  }
  return sized as T;
}

/**
 * How many events, ending with the last, one page holds: as many as fit in `max` bytes, and at least
 * one, which `phoneSized` keeps under it.
 */
export function eventsThatFit(events: readonly unknown[], max: number = PAGE_EVENTS_MAX_BYTES): number {
  let bytes = 0;
  for (let n = 0; n < events.length; n++) {
    bytes += bytesOf(events[events.length - 1 - n]) + 1;
    if (bytes > max && n > 0) return n;
  }
  return events.length;
}
