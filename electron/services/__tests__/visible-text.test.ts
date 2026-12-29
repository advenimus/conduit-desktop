import { describe, expect, it } from 'vitest';
import { visibleText } from '../visible-text.js';

describe('visibleText', () => {
  it('leaves readable text alone, in any script, with its line breaks and tabs', () => {
    const text = 'echo "café  日本語 שלום"\n\tls -la | grep é 🚀';
    expect(visibleText(text)).toBe(text);
  });

  it.each([
    ['a terminal escape', 'ls\u001b[2K', 'ls\\x1B[2K'],
    ['a C1 control', 'a\u009bb', 'a\\x9Bb'],
    ['a right-to-left override', 'ls \u202Ehs.lave\u202C', 'ls \\u202Ehs.lave\\u202C'],
    ['a direction mark', 'rm\u200F -rf', 'rm\\u200F -rf'],
    ['a zero-width space', 'rm\u200B -rf /', 'rm\\u200B -rf /'],
    ['zero-width joiners', 'web\u200C-\u200D01', 'web\\u200C-\\u200D01'],
    ['a word joiner', 'web\u2060-01', 'web\\u2060-01'],
    ['a soft hyphen', 'web\u00AD01', 'web\\xAD01'],
    ['a byte order mark', '\uFEFFls', '\\uFEFFls'],
    ['a line separator', 'ls\u2028rm x', 'ls\\u2028rm x'],
    ['a filler letter', 'ls\u3164-la', 'ls\\u3164-la'],
    ['a tag letter, which holds words nobody sees', `ls${String.fromCodePoint(0xe0072)}`, 'ls\\u{E0072}'],
  ])('shows %s', (_, hidden, shown) => {
    expect(visibleText(hidden)).toBe(shown);
  });
});
