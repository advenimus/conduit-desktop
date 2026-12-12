// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getRegister } from '../state-view.js';
import { memoryAutoResolutions, mergeMemoryHistory } from '../memory-auto-resolve.js';
import { cipherOfKey } from '../../memory/memory-seal.js';
import { encrypt, decrypt } from '../../vault/crypto.js';
import { listConflicts } from '../conflicts.js';
import { app, applyResolution, entryKey, implicitFor, keysFor, makeCtx, ringOf, stateOf } from './conflicts-fixtures.js';

const ctx = makeCtx(ringOf(keysFor('pw', 'salt')));
const editor = (kind: 'agent' | 'user', at: string) => ({ kind, ...(kind === 'agent' ? { name: 'Claude' } : {}), at });
const meta = (at: string, kind: 'agent' | 'user') => ({ v: 1, about: 'you', author: { kind: 'agent', name: 'Claude' }, last_editor: editor(kind, at), reviewed_at: at });
const rev = (at: string, kind: 'agent' | 'user', text: string) => ({ at, author: kind === 'agent' ? { kind, name: 'Claude' } : { kind }, text });

const META = entryKey('m1', 'config.memory');
const TEXT = entryKey('m1', 'config.memory_text');
const HISTORY = entryKey('m1', 'config.memory_history');

// Device 7 (a phone) and device 9 (a desktop) both changed memory m1 after the shared first save.
const first = rev('2026-12-12T10:00:00.000Z', 'agent', 'sealed-first');
const phone = { meta: meta('2026-12-12T10:03:00.000Z', 'agent'), text: 'sealed-phone', history: [first, rev('2026-12-12T10:03:00.000Z', 'agent', 'sealed-phone')] };
const desk = { meta: meta('2026-12-12T10:05:00.000Z', 'user'), text: 'sealed-desk', history: [first, rev('2026-12-12T10:05:00.000Z', 'user', 'sealed-desk')] };

function conflicted(order: 'phone-first' | 'desk-first') {
  const [a, b] = order === 'phone-first' ? [phone, desk] : [desk, phone];
  const [devA, devB] = order === 'phone-first' ? [7, 9] : [9, 7];
  const sib = (key: typeof META, dev: number, value: unknown) => app(key, dev, 1000 + dev, JSON.stringify(value));
  return stateOf([
    { key: META, sibs: [sib(META, devA, a.meta), sib(META, devB, b.meta)] },
    { key: TEXT, sibs: [sib(TEXT, devA, a.text), sib(TEXT, devB, b.text)] },
    { key: HISTORY, sibs: [sib(HISTORY, devA, a.history), sib(HISTORY, devB, b.history)] },
  ]);
}

function settled(order: 'phone-first' | 'desk-first') {
  const state = conflicted(order);
  const next = applyResolution(state, memoryAutoResolutions(state, ctx), ctx);
  const one = (key: typeof META) => {
    const sibs = getRegister(next, key)!.sibs;
    expect(sibs).toHaveLength(1);
    return JSON.parse(sibs[0].value as string);
  };
  return { meta: one(META), text: one(TEXT), history: one(HISTORY) };
}

describe('two versions of one memory', () => {
  it('resolve by themselves: the newest edit wins, its sealed text is copied as is, every revision is kept', () => {
    expect(settled('phone-first')).toEqual({
      meta: desk.meta,
      text: 'sealed-desk',
      history: [first, phone.history[1], desk.history[1]],
    });
  });

  it('resolve to the same value on any device, whatever order it holds the versions in', () => {
    expect(settled('desk-first')).toEqual(settled('phone-first'));
  });

  it('leave other registers to the user', () => {
    const content = entryKey('m1', 'config.content');
    const state = stateOf([{ key: content, sibs: [app(content, 7, 1007, '"a"'), app(content, 9, 1009, '"b"')] }]);
    expect(memoryAutoResolutions(state, ctx)).toEqual([]);
  });
});

describe('a memory conflict shown before it settles', () => {
  it('never carries a sealed text or revision to the window', () => {
    const cctx = { implicit: implicitFor(ctx), structural: [], snoozed: new Set<string>(), candidateLabels: new Map(), repairedKeys: new Set<string>() };
    const shown = JSON.stringify(listConflicts(conflicted('phone-first'), cctx as never));
    expect(shown).toContain('m1');
    expect(shown).not.toContain('sealed-');
  });
});

describe('versions of one memory that differ only in sealing', () => {
  const older = keysFor('old', 'salt-0');
  const ringCtx = makeCtx(ringOf(keysFor('pw', 'salt'), older));
  const ring = ringCtx.keys;
  const sealWith = (k: Buffer, text: string) => cipherOfKey(k, { encrypt, decrypt }).sealText(text);
  const opener = (sealed: string) => cipherOfKey(ring.current.kEpoch, { encrypt, decrypt }, () => [older.kEpoch]).openText(sealed);

  it('keep one revision for the same time and text, whichever key sealed it, the same on every device', () => {
    const underOld = { at: '2026-12-12T10:00:00.000Z', author: { kind: 'agent' as const, name: 'Claude' }, text: sealWith(older.kEpoch, 'I use zsh') };
    const underNew = { ...underOld, text: sealWith(ring.current.kEpoch, 'I use zsh') };
    const later = { at: '2026-12-12T11:00:00.000Z', author: { kind: 'user' as const }, text: sealWith(older.kEpoch, 'I use fish') };
    const one = mergeMemoryHistory([[underOld, later], [underNew]], undefined, opener);
    const other = mergeMemoryHistory([[underNew], [underOld, later]], undefined, opener);
    expect(one).toEqual(other);
    expect(one.map((r) => opener(r.text))).toEqual(['I use zsh', 'I use fish']);
    expect(one[0].text).toBe([underOld.text, underNew.text].sort().pop());
  });

  it('settle by themselves with no review: the text is one of the sealed values, copied as is', () => {
    const t1 = sealWith(older.kEpoch, 'I use zsh');
    const t2 = sealWith(ring.current.kEpoch, 'I use zsh');
    const h1 = [{ at: '2026-12-12T10:00:00.000Z', author: { kind: 'agent', name: 'Claude' }, text: t1 }];
    const h2 = [{ ...h1[0], text: t2 }];
    const sib = (key: typeof META, dev: number, value: unknown) => app(key, dev, 1000 + dev, JSON.stringify(value));
    const m = meta('2026-12-12T10:00:00.000Z', 'agent');
    const state = stateOf([
      { key: TEXT, sibs: [sib(TEXT, 7, t1), sib(TEXT, 9, t2)] },
      { key: HISTORY, sibs: [sib(HISTORY, 7, h1), sib(HISTORY, 9, h2)] },
      { key: META, sibs: [sib(META, 7, m)] },
    ]);
    const next = applyResolution(state, memoryAutoResolutions(state, ringCtx), ringCtx);
    const cctx = { implicit: implicitFor(ringCtx), structural: [], snoozed: new Set<string>(), candidateLabels: new Map(), repairedKeys: new Set<string>() };
    expect(listConflicts(next, cctx as never)).toEqual([]);
    const text = JSON.parse(getRegister(next, TEXT)!.sibs[0].value as string);
    expect([t1, t2]).toContain(text);
    expect(JSON.parse(getRegister(next, HISTORY)!.sibs[0].value as string)).toHaveLength(1);
  });
});
