// @vitest-environment node
import v8 from 'node:v8';
import vm from 'node:vm';
import { describe, it, expect } from 'vitest';
import { toPlainText } from '../ansi.js';
import { DisplayFilter } from '../display-filter.js';
import { RawOutput } from '../raw-output.js';

const ID = 'abcdef012345';
const START = `__CONDUIT_START_${ID}__`;
const END = `__CONDUIT_END_${ID}_EXIT_0__`;
const RUN = '\r'.repeat(128 * 1024);
/** One pass takes a few ms; reading the run again from each of its characters, or for each chunk, takes seconds. */
const LIMIT_MS = 1_000;

function inChunks(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let at = 0; at < text.length; at += size) chunks.push(text.slice(at, at + size));
  return chunks;
}

function expectQuick(run: () => void): void {
  const started = performance.now();
  run();
  expect(performance.now() - started).toBeLessThan(LIMIT_MS);
}

describe.each([
  ['in one chunk', RUN.length + 1],
  ['in small chunks', 4],
])('a long run of carriage returns, %s', (_how, size) => {
  const chunks = inChunks(`${RUN}x`, size);

  it.each([
    ['outside an execution', false, [], [], `${RUN}x`],
    ['while the echo is hidden', true, [], [`${START}\r\n`], 'run\r\n'],
    ['in the output', true, [`${START}\r\n`], [], `run\r\n${RUN}x`],
    ['in the output, up to the end marker', true, [`${START}\r\n`], [`\r\n${END}\r\n$ `], `run\r\n${RUN}x$ `],
  ])('is shown in a bounded time %s', (_where, exec, before, after, expected) => {
    let shown = '';
    const filter = new DisplayFilter((text) => { shown += text; });
    if (exec) filter.beginExec(ID, 'run');
    before.forEach((chunk) => filter.push(chunk));
    expectQuick(() => [...chunks, ...after].forEach((chunk) => filter.push(chunk)));
    filter.dispose();
    expect(shown === expected).toBe(true);
  });

  it('is shown in a bounded time right after the end marker', () => {
    let shown = '';
    const filter = new DisplayFilter((text) => { shown += text; });
    filter.beginExec(ID, 'run');
    filter.push(`${START}\r\nout\r\n${END}`);
    expectQuick(() => chunks.forEach((chunk) => filter.push(chunk)));
    filter.dispose();
    expect(shown === `run\r\nout${RUN}x`).toBe(true);
  });

  it('is kept as raw output in a bounded time', () => {
    const raw = new RawOutput();
    raw.append('gone');
    expectQuick(() => chunks.forEach((chunk) => raw.append(chunk)));
    expect(raw.read(10)).toBe('x');
  });
});

it('drops the start of an endless line in a bounded time, without going over the rest for each small chunk', () => {
  const kept = 4 * 1024 * 1024;
  const raw = new RawOutput();
  for (let i = 0; i < kept; i++) raw.append('x');
  expectQuick(() => { for (let i = 0; i < 2_000; i++) raw.append('y'); });
  expect(raw.read(1) === 'x'.repeat(kept - 2_000) + 'y'.repeat(2_000)).toBe(true);
});

it('never holds more than 5 MB of an endless line', () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc') as () => void;
  const heap = () => {
    gc();
    return process.memoryUsage().heapUsed;
  };
  const raw = new RawOutput();
  const before = heap();
  let most = 0;
  for (let i = 0; i < 200; i++) {
    raw.append(`${i} `.padEnd(65_536, 'x'));
    if (i >= 60) most = Math.max(most, heap() - before);
  }
  expect(raw.read(1)).toHaveLength(4 * 1024 * 1024);
  expect(most).toBeLessThan(5_000_000);
});

it('reads a long run of carriage returns as plain text in a bounded time', () => {
  expectQuick(() => expect(toPlainText(`gone${RUN}x\none${RUN}\ntwo`)).toBe('x\none\ntwo'));
});
