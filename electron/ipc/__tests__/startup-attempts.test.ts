// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { StartupAttempts } from '../startup-attempts.js';

const now = () => 0;

function begun(ids: string[]) {
  const a = new StartupAttempts(now);
  a.consume();
  a.begin(ids);
  return a;
}

describe('the start and its automatic tries, per vault', () => {
  it('plans once per start', () => {
    const a = new StartupAttempts(now);
    expect([a.plannedId('A'), a.attemptFor('A')]).toEqual([null, null]);
    expect(a.consume()).toEqual({ rearmed: null });
    expect(a.consume()).toBeNull();
  });

  it('each vault the plan opens by itself gets its own first try; no other vault gets one', () => {
    const a = begun(['A', 'B']);
    expect(a.attemptFor('A')?.attemptKind()).toBe('first');
    expect(a.attemptFor('B')?.attemptKind()).toBe('first');
    expect(a.attemptFor('C')).toBeNull();
  });

  it('a try is for the planned vault a request names; a vault not planned has none, even when one vault is planned', () => {
    const one = begun(['A']);
    expect([one.plannedId('A'), one.plannedId('Z')]).toEqual(['A', null]);
    expect(one.attemptFor('Z')).toBeNull();
    expect(begun([]).attemptFor('A')).toBeNull();
  });

  it('ending one vault, a person unlocking one, or a lock of one leaves the others', () => {
    const a = begun(['A', 'B', 'C', 'D']);
    for (const id of ['A', 'B', 'C', 'D']) a.attemptFor(id)?.markFailed();
    a.finish('A');
    a.userUnlocked('B');
    a.locked(false, ['C']);
    expect(['A', 'B', 'C', 'D'].map((id) => a.attemptFor(id)?.attemptKind())).toEqual([null, null, null, 'retry']);
    a.finish();
    expect(a.attemptFor('D')?.attemptKind()).toBeNull();
    expect(() => {
      a.finish('Z');
      a.userUnlocked('Z');
      a.locked(true, ['Z']);
    }).not.toThrow();
  });
});

describe('closing the window and showing it again (spec 4.6, per vault)', () => {
  it('re-arms the start for the vaults that opened by themselves and were not locked since', () => {
    const a = begun(['A', 'B', 'C']);
    a.attemptFor('A')?.succeeded();
    a.attemptFor('B')?.succeeded();
    a.locked(false, ['B']);
    a.locked(true, ['A', 'B', 'C']);
    expect(a.shown()).toBe(true);
    expect(a.consume()).toEqual({ rearmed: new Set(['A']) });
    expect(a.consume()).toBeNull();
    expect(a.shown()).toBe(false);
  });

  it('a vault a person unlocked, or none at all, never re-arms', () => {
    const a = begun(['A']);
    a.userUnlocked('A');
    a.locked(true, ['A']);
    expect(a.shown()).toBe(false);
    expect(a.consume()).toBeNull();
  });

  it('a second launch with a link or a file cancels the re-arm', () => {
    const a = begun(['A']);
    a.attemptFor('A')?.succeeded();
    a.locked(true, ['A']);
    a.cancelRearm();
    expect(a.shown()).toBe(false);
  });

  it('the re-armed start plans fresh first tries', () => {
    const a = begun(['A']);
    a.attemptFor('A')?.succeeded();
    a.locked(true, ['A']);
    a.shown();
    a.consume();
    a.begin(['A']);
    expect(a.attemptFor('A')?.attemptKind()).toBe('first');
  });
});
