import { describe, expect, it } from 'vitest';
import { LineReader } from '../line-reader.js';

describe('reading lines from chunks', () => {
  it('gives each line once its newline arrives, joined across chunks', () => {
    const reader = new LineReader();
    expect(reader.push('{"a":')).toEqual([]);
    expect(reader.pendingLength).toBe(5);
    expect(reader.push('1}\n{"b"')).toEqual(['{"a":1}']);
    expect(reader.pendingLength).toBe(4);
    expect(reader.push(':2}\n\nlast')).toEqual(['{"b":2}', '']);
    expect(reader.pendingLength).toBe(4);
  });

  it('gives several lines from one chunk, in order', () => {
    expect(new LineReader().push('one\ntwo\nthree\n')).toEqual(['one', 'two', 'three']);
  });
});
