/**
 * A memory changed on two devices at once conflicts on its metadata, sealed text and history
 * registers (spec M4.1). The app settles all three itself, choosing only from the versions, so two
 * devices that resolve at the same time write the same value. Nothing is sealed again: the winning
 * sealed text is copied as is, so the result never depends on a random nonce.
 */

import { appendRevision } from '../knowledge/kb-revisions.js';
import { readMemoryHistory, type MemoryRevision } from '../memory/memory-model.js';
import { conflictedRegisters } from './conflicts-shared.js';
import { resolveField } from './conflicts-resolve.js';
import { mergeKbMeta } from './kb-auto-resolve.js';
import { isEligible } from './sibling.js';
import { TBL } from './types.js';
import type { LocalWrite, SyncContext, SyncState } from './types.js';

export const MEMORY_META_REG = 'config.memory';
export const MEMORY_TEXT_REG = 'config.memory_text';
export const MEMORY_HISTORY_REG = 'config.memory_history';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function parse(value: unknown): unknown {
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The KB 5.1 rule: the newest edit wins; the newest review time any version recorded is kept. */
export function mergeMemoryMeta(versions: readonly Json[]): Json {
  return mergeKbMeta(versions);
}

/** Every revision of every version, once (same time and sealed text), oldest first, capped as usual. */
export function mergeMemoryHistory(versions: readonly unknown[][], reviewedAt: string | undefined): MemoryRevision[] {
  const seen = new Map<string, MemoryRevision>();
  for (const list of versions) {
    for (const rev of readMemoryHistory({ memory_history: list })) {
      const key = `${rev.at}\u0000${rev.text}`;
      if (!seen.has(key)) seen.set(key, rev);
    }
  }
  const all = [...seen.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.text < b.text ? -1 : 1));
  return all.reduce<MemoryRevision[]>((acc, rev) => appendRevision(acc, rev, reviewedAt), []);
}

/** The sealed text whose newest revision in any version is newest; a tie or no revision: the greater string. */
export function chooseMemoryText(texts: readonly string[], histories: readonly unknown[][]): string {
  const newest = new Map<string, string>();
  for (const list of histories) {
    for (const rev of readMemoryHistory({ memory_history: list })) {
      if (rev.at > (newest.get(rev.text) ?? '')) newest.set(rev.text, rev.at);
    }
  }
  const rank = (t: string) => newest.get(t) ?? '';
  return [...texts].sort((a, b) => (rank(a) !== rank(b) ? (rank(a) < rank(b) ? -1 : 1) : a < b ? -1 : a > b ? 1 : 0)).pop()!;
}

function eligibleValues(sibs: readonly { flags: number; value: unknown }[]): unknown[] {
  return sibs.filter((s) => isEligible(s as never)).map((s) => parse(s.value));
}

/** Writes that settle every memory conflict in `state`. */
export function memoryAutoResolutions(state: SyncState, ctx: SyncContext): LocalWrite[] {
  const writes: LocalWrite[] = [];
  const regs = new Set([MEMORY_META_REG, MEMORY_TEXT_REG, MEMORY_HISTORY_REG]);
  const conflicted = conflictedRegisters(state).filter((c) => c.reg.key.tbl === TBL.entries && regs.has(c.reg.key.reg));
  for (const { row, reg } of conflicted) {
    const values = eligibleValues(reg.sibs);
    if (values.length < 2) continue;
    const histories = () => eligibleValues(row.regs.get(MEMORY_HISTORY_REG)?.sibs ?? []).filter(Array.isArray) as unknown[][];
    let merged: unknown;
    if (reg.key.reg === MEMORY_META_REG) {
      const metas = values.filter(isObject);
      if (metas.length !== values.length) continue;
      merged = mergeMemoryMeta(metas);
    } else if (reg.key.reg === MEMORY_TEXT_REG) {
      const texts = values.filter((v): v is string => typeof v === 'string');
      if (texts.length !== values.length) continue;
      merged = chooseMemoryText(texts, histories());
    } else {
      const lists = values.filter(Array.isArray) as unknown[][];
      if (lists.length !== values.length) continue;
      const metas = eligibleValues(row.regs.get(MEMORY_META_REG)?.sibs ?? []).filter(isObject);
      const reviewed = metas.map((m) => str(m.reviewed_at)).filter(Boolean).sort().pop();
      merged = mergeMemoryHistory(lists, reviewed);
    }
    writes.push(...resolveField(state, reg.key, { kind: 'value', value: JSON.stringify(merged) }, ctx));
  }
  return writes;
}
