/**
 * Which memories a chat loads (spec M4.3): most used first, then newest change, added while their
 * text totals at most the cap; the rest are left out and counted. Pure.
 */

import type { MemoryUse } from './memory-uses.js';

export const LOAD_CAP = 4000;
export const STALE_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface Rankable {
  id: string;
  text: string;
  /** When the memory last changed. */
  at: string;
}

const countOf = (uses: (id: string) => MemoryUse | null, id: string) => uses(id)?.count ?? 0;
const textLength = (text: string) => Array.from(text).length;

/** Most used first, then newest change; equal ones keep a fixed order by id. */
export function rankMemories<T extends Rankable>(memories: readonly T[], uses: (id: string) => MemoryUse | null): T[] {
  return [...memories].sort(
    (a, b) => countOf(uses, b.id) - countOf(uses, a.id) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** The ranked memories that fit the cap, in order, and how many the rest are. */
export function cutAtCap<T extends Rankable>(ranked: readonly T[], cap = LOAD_CAP): { loaded: T[]; leftOut: number } {
  let total = 0;
  const loaded: T[] = [];
  for (const memory of ranked) {
    total += textLength(memory.text);
    if (total > cap) break;
    loaded.push(memory);
  }
  return { loaded, leftOut: ranked.length - loaded.length };
}

/** 180 days or more with no use and no change. */
export function isStale(changedAt: string, use: MemoryUse | null, now: string): boolean {
  const last = Math.max(Date.parse(changedAt) || 0, use ? Date.parse(use.at) || 0 : 0);
  return Date.parse(now) - last >= STALE_DAYS * DAY_MS;
}
