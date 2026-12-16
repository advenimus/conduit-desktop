// @vitest-environment node
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readPipeLines } from '../helper-pipe-lines.js';

describe("the WebView2 helper's pipe", () => {
  it('keeps a character whole when its bytes arrive in two chunks', async () => {
    const pipe = new PassThrough();
    const lines: string[] = [];
    readPipeLines(pipe, (line) => lines.push(line));
    const bytes = Buffer.from('{"title":"Café 東京 😀"}\n', 'utf8');
    const split = bytes.indexOf(Buffer.from('東', 'utf8')) + 1;
    pipe.write(bytes.subarray(0, split));
    pipe.write(bytes.subarray(split));
    pipe.end();
    await new Promise((resolve) => pipe.on('end', resolve));
    expect(lines).toEqual(['{"title":"Café 東京 😀"}']);
  });
});
