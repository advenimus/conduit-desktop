// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { someLineOpens, wholeLines } from '../sealed-store.js';

describe('the lines of a sealed-lines store', () => {
  it('counts only lines written whole: a last line with no end was cut short', () => {
    expect(wholeLines('a\nb\nc')).toEqual(['a', 'b']);
    expect(wholeLines('a\n\nb\n')).toEqual(['a', 'b']);
    expect(wholeLines('cut')).toEqual([]);
    expect(wholeLines('')).toEqual([]);
  });

  it('opens under a key when no whole line is saved or at least one opens, and not when none does', () => {
    const opensUnder = (line: string) => line.startsWith('ok');
    expect(someLineOpens([], opensUnder)).toBe(true);
    expect(someLineOpens(['bad', 'ok-1'], opensUnder)).toBe(true);
    expect(someLineOpens(['bad', 'worse'], opensUnder)).toBe(false);
  });
});
