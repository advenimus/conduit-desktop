// @vitest-environment node
// The uses file: only a file of this version is read, a missing one is no failure, a damaged or
// unwritable one costs only the order (logged by kind), and nothing is written when nothing changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileMemoryUses } from '../memory-uses.js';

const at = '2026-12-12T10:00:00.000Z';
const dirs: string[] = [];

function fileIn(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-uses-file-'));
  dirs.push(dir);
  return path.join(dir, 'chats', 'memory-uses.json');
}

function written(file: string, body: unknown): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  return file;
}

const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('reading the uses file', () => {
  it('reads a file of this version, and nothing of another version or shape, without a warning', () => {
    const warn = quiet();
    const good = written(fileIn(), { v: 1, uses: { a: { n: 2, at } } });
    const newer = written(fileIn(), { v: 2, uses: { a: { n: 2, at } } });
    const noUses = written(fileIn(), { v: 1, uses: null });

    expect(fileMemoryUses(() => good).of('a')).toEqual({ count: 2, at });
    expect(fileMemoryUses(() => newer).of('a')).toBeNull();
    expect(fileMemoryUses(() => noUses).of('a')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('starts empty from a missing file with no warning, and from one it cannot read with a warning by kind', () => {
    const warn = quiet();
    const missing = fileIn();
    const folder = fileIn();
    fs.mkdirSync(folder, { recursive: true });

    expect(fileMemoryUses(() => missing).of('a')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(fileMemoryUses(() => folder).of('a')).toBeNull();
    expect(warn).toHaveBeenCalledWith('[memory] could not read memory uses', { name: 'Error' });
  });

  it('logs a damaged file by kind and starts empty', () => {
    const warn = quiet();
    const damaged = written(fileIn(), '{"v":1,"uses":');

    expect(fileMemoryUses(() => damaged).of('a')).toBeNull();
    expect(warn).toHaveBeenCalledWith('[memory] could not parse memory uses; starting empty', { name: 'SyntaxError' });
  });
});

describe('writing the uses file', () => {
  it('writes nothing for no ids, or a drop of an id it never counted', () => {
    const file = fileIn();
    const uses = fileMemoryUses(() => file);

    uses.record([], at);
    uses.drop(['never']);

    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps a drop and a merge for the next start', () => {
    const file = fileIn();
    const uses = fileMemoryUses(() => file);
    uses.record(['a', 'b', 'c'], at);
    uses.record(['a'], at);

    uses.merge('a', ['a', 'b'], at);
    uses.drop(['c']);

    const again = fileMemoryUses(() => file);
    expect([again.of('a')?.count, again.of('b'), again.of('c')]).toEqual([4, null, null]);
  });

  it('logs a file it cannot write by kind, and keeps counting here', () => {
    const warn = quiet();
    const blocker = written(fileIn(), 'a file where the folder should be');
    const file = path.join(blocker, 'memory-uses.json');
    const uses = fileMemoryUses(() => file);

    uses.record(['a'], at);

    expect(uses.of('a')).toEqual({ count: 1, at });
    expect(warn).toHaveBeenCalledWith('[memory] could not save memory uses', { name: 'Error' });
  });
});

describe('a failure that is not an Error', () => {
  it('is logged as an Error by kind', async () => {
    const warn = quiet();
    const { logSkipped } = await import('../memory-log.js');

    logSkipped('could not do it', 'a string with a secret');

    expect(warn).toHaveBeenCalledWith('[memory] could not do it', { name: 'Error' });
  });
});
