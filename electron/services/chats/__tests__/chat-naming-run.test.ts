// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runOneShot } from '../chat-naming-run.js';

let dir: string;

function program(body: string): string {
  const file = path.join(dir, 'program');
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

const run = (executable: string, extra: Partial<Parameters<typeof runOneShot>[0]> = {}) =>
  runOneShot({ executable, args: [], env: { PATH: process.env.PATH ?? '' }, cwd: dir, input: '', timeoutMs: 5_000, ...extra });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-naming-run-'));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('running a provider program once', () => {
  it('writes the input to it and answers with what it printed', async () => {
    const echo = program('read line; printf "got: %s|%s|%s" "$line" "$1" "$(pwd -P)"');
    expect(await run(echo, { input: 'Check db-01\n', args: ['--flag'] })).toBe(`got: Check db-01|--flag|${fs.realpathSync(dir)}`);
  });

  it('runs with only the environment it is given', async () => {
    const env = program('printf "%s" "${SECRET_TOKEN:-none}"');
    process.env.SECRET_TOKEN = 'leaked';
    try {
      expect(await run(env)).toBe('none');
    } finally {
      delete process.env.SECRET_TOKEN;
    }
  });

  it('fails when the program exits with an error', async () => {
    await expect(run(program('echo partial; exit 3'))).rejects.toThrow('it exited with 3');
  });

  it('stops a program that runs past the time limit', async () => {
    const started = Date.now();
    await expect(run(program('sleep 5'), { timeoutMs: 200 })).rejects.toThrow('it ran past 200 ms');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('fails when the program cannot start', async () => {
    await expect(run(path.join(dir, 'missing'))).rejects.toThrow('it did not start');
  });
});
