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
import { isMemoryEntry, type MemoryEditor, type MemoryRevision } from '../memory-model.js';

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
