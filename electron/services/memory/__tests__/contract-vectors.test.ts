// @vitest-environment node
// Runs the memory contract vectors (spec Part 3, M4.1). The iOS app is to run the same files, so a
// failure here means desktop drifted from the contract, not that the vectors need updating.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isEmbeddedSecret, isHiddenConfig, isKbArticle } from '../../knowledge/kb-model.js';
import { appendRevision, baselineRevision, hasUnseenAgentEdit } from '../../knowledge/kb-revisions.js';
import { chooseMemoryText, mergeMemoryHistory, mergeMemoryMeta } from '../../sync/memory-auto-resolve.js';
import { applyChatEvent, newTranscript, type ChatEvent } from '../../chats/chat-events.js';
import { decrypt } from '../../vault/crypto.js';
import { isMemoryEntry, memoryTextProblem, readMemory, readMemoryHistory, readSealedText, type MemoryEditor, type MemoryRevision } from '../memory-model.js';
import { cutAtCap, isStale, rankMemories, type Rankable } from '../memory-rank.js';
import { cipherOfKey, MEMORY_SEAL_PREFIX, memoryTextKey, UNREADABLE_MESSAGE } from '../memory-seal.js';
import type { MemoryUse } from '../memory-uses.js';

const VECTORS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '__vectors__');

interface VectorCase {
  name: string;
  fn?: string;
  input: unknown;
  expect: unknown;
}

function run(file: string, call: (c: VectorCase) => unknown): void {
  const { cases } = JSON.parse(fs.readFileSync(path.join(VECTORS, file), 'utf-8')) as { cases: VectorCase[] };
  describe(file, () => {
    for (const c of cases) it(c.name, () => expect(call(c)).toEqual(c.expect));
  });
}

/** The rule apps shipped before memory: KB contract 1.3 as it stood. */
function shippedRule(config: Record<string, unknown>): boolean {
  const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  return isObject(config.kb) || isObject(config.embedded);
}

run('hidden.json', (c) => {
  if (c.fn === 'hiddenByShippedRule') return shippedRule(c.input as Record<string, unknown>);
  if (c.fn === 'reads') {
    const entry = c.input as { entry_type: string; config: unknown };
    return { memory: isMemoryEntry(entry), kb_article: isKbArticle(entry), embedded_secret: isEmbeddedSecret(entry) };
  }
  return isHiddenConfig(c.input);
});

type Step = { op: 'save'; at: string; author: MemoryEditor; text: string } | { op: 'keep' } | { op: 'undo'; at: string };

run('revisions.json', (c) => {
  let history: MemoryRevision[] = [];
  let lastEditor: (MemoryEditor & { at: string }) | undefined;
  let reviewedAt: string | undefined;
  const snapshot = () => {
    const baseline = baselineRevision(history, reviewedAt);
    return {
      count: history.length,
      latest_text: history[history.length - 1]?.text,
      unseen: hasUnseenAgentEdit({ last_editor: lastEditor, reviewed_at: reviewedAt }),
      baseline_text: baseline ? baseline.text : null,
    };
  };
  return (c.input as Step[]).map((step) => {
    if (step.op === 'save') {
      history = appendRevision(history, { at: step.at, author: step.author, text: step.text }, reviewedAt);
      lastEditor = { ...step.author, at: step.at };
    } else if (step.op === 'keep') {
      reviewedAt = history[history.length - 1]?.at;
    } else {
      const baseline = baselineRevision(history, reviewedAt);
      if (!baseline) return { error: 'no_baseline' };
      const author: MemoryEditor = { kind: 'user' };
      history = appendRevision(history, { at: step.at, author, reason: 'Undo agent edits', text: baseline.text }, step.at);
      lastEditor = { ...author, at: step.at };
      reviewedAt = step.at;
    }
    return snapshot();
  });
});

run('autoresolve.json', (c) => {
  if (c.fn === 'mergeMemoryMeta') return mergeMemoryMeta(c.input as Record<string, unknown>[]);
  if (c.fn === 'chooseMemoryText') {
    const { texts, histories } = c.input as { texts: string[]; histories: unknown[][] };
    return chooseMemoryText(texts, histories);
  }
  const { versions, reviewed_at } = c.input as { versions: unknown[][]; reviewed_at: string | null };
  return mergeMemoryHistory(versions, reviewed_at ?? undefined);
});

const keyOf = (hex: string) => Buffer.from(hex, 'hex');

type OpenInput = { key: string; ring?: string[]; entry_id: string; sealed: string };
type SealInput = { key: string; entry_id: string; text: string };
type TeamRowInput = { key: string; entry_id: string; config_encrypted: string };

run('seal.json', (c) => {
  if (c.fn === 'key') return { memory_key: memoryTextKey(keyOf((c.input as { key: string }).key)).toString('hex') };
  if (c.fn === 'seal') {
    const { key, entry_id, text } = c.input as SealInput;
    const cipher = cipherOfKey(keyOf(key));
    const a = cipher.sealText(text, entry_id);
    const b = cipher.sealText(text, entry_id);
    const bytes = Buffer.from(a.slice(MEMORY_SEAL_PREFIX.length), 'base64').length;
    return { prefix: a.startsWith(MEMORY_SEAL_PREFIX), bytes, opens: cipher.openText(a, entry_id) === text, distinct: a !== b };
  }
  if (c.fn === 'teamRow') {
    const { key, entry_id, config_encrypted } = c.input as TeamRowInput;
    const config = JSON.parse(decrypt(Buffer.from(config_encrypted, 'base64'), keyOf(key)).toString('utf-8')) as Record<string, unknown>;
    const cipher = cipherOfKey(keyOf(key));
    return {
      text: cipher.openText(readSealedText(config)!, entry_id),
      history_texts: readMemoryHistory(config).map((r) => cipher.openText(r.text, entry_id)),
      hidden: isHiddenConfig(config) && readMemory(config) !== null,
    };
  }
  const { key, ring, entry_id, sealed } = c.input as OpenInput;
  const cipher = cipherOfKey(keyOf(key), ring ? () => ring.map(keyOf) : undefined);
  try {
    return { text: cipher.openText(sealed, entry_id) };
  } catch (err) {
    return { error: (err as Error).message === UNREADABLE_MESSAGE ? 'unreadable' : (err as Error).message };
  }
});

type MemoryInput = Rankable & { repeat?: number };

run('load.json', (c) => {
  if (c.fn === 'stale') {
    const { changed_at, use, now } = c.input as { changed_at: string; use: MemoryUse | null; now: string };
    return isStale(changed_at, use, now);
  }
  const { cap, memories, uses } = c.input as { cap?: number; memories: MemoryInput[]; uses: Record<string, MemoryUse> };
  const sized = memories.map((m) => ({ id: m.id, at: m.at, text: m.text.repeat(m.repeat ?? 1) }));
  const { loaded, leftOut } = cutAtCap(rankMemories(sized, (id) => uses[id] ?? null), cap);
  return { loaded: loaded.map((m) => m.id), leftOut };
});

run('text.json', (c) => {
  const { text, unit, times } = c.input as { text?: string; unit?: string; times?: number };
  return { ok: memoryTextProblem(text ?? (unit ?? '').repeat(times ?? 0)) === null };
});

describe('events.json', () => {
  const { cases } = JSON.parse(fs.readFileSync(path.join(VECTORS, 'events.json'), 'utf-8')) as {
    cases: { name: string; event: ChatEvent; desktop: { role?: string | null; undoes?: string; keeps?: string; answers?: string; memoryOff?: true }; phone: string }[];
  };
  for (const c of cases) {
    it(c.name, () => {
      expect(c.phone).toBe('shown');
      const saved = applyChatEvent(newTranscript('claude'), { type: 'memory_changed', id: 'n1', change: { action: 'saved', vault: { id: 'v', name: 'V' }, memory_id: 'm', text: 't', at: '2026-12-12T10:00:00.000Z', waiting: true } });
      const noted = c.desktop.answers ? applyChatEvent(saved, { type: 'memory_home_offered', id: c.desktop.answers }) : saved;
      const before = noted.messages.length;
      const after = applyChatEvent(noted, c.event);
      if (c.desktop.undoes || c.desktop.keeps) {
        expect(after.messages).toHaveLength(before);
        const marked = c.desktop.undoes ? { note: c.desktop.undoes, mark: { undone: true } } : { note: c.desktop.keeps, mark: { kept: true } };
        expect(after.messages.find((m) => m.role === 'memory' && m.note === marked.note)).toMatchObject(marked.mark);
      } else if (c.desktop.answers) {
        expect(after.messages).toHaveLength(before);
        expect(after.messages.find((m) => m.role === 'memory_offer' && m.offer === c.desktop.answers)).toMatchObject({ status: (c.event as { answer: string }).answer });
      } else if (c.desktop.memoryOff) {
        expect([after.messages.length, after.memoryOff]).toEqual([before, true]);
      } else {
        expect(after.messages).toHaveLength(before + 1);
        expect(after.messages[before]?.role).toBe(c.desktop.role);
      }
    });
  }
});
