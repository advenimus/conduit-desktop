// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findProgram } from '../find-program.js';

const folders: string[] = [];
afterEach(() => {
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
});

function tempFolder(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-find-program-')));
  folders.push(dir);
  return dir;
}

function program(file: string, mode = 0o755): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\n', { mode });
  return file;
}

describe("finding the user's own Claude Code and Codex", () => {
  it("finds Claude in a known install folder when the app was started without the shell's PATH", () => {
    const home = tempFolder();
    const claude = program(path.join(home, '.local', 'bin', 'claude'));
    expect(findProgram('claude', { env: { PATH: '/usr/bin:/bin' }, home, platform: 'darwin' })).toBe(claude);
  });

  it('finds Codex in a known install folder the same way', () => {
    const home = tempFolder();
    const codex = program(path.join(home, '.npm-global', 'bin', 'codex'));
    expect(findProgram('codex', { env: { PATH: '' }, home, platform: 'darwin' })).toBe(codex);
  });

  it('prefers the copy on PATH, as the shell would run it', () => {
    const home = tempFolder();
    program(path.join(home, '.local', 'bin', 'claude'));
    const onPath = program(path.join(home, 'tools', 'claude'));
    expect(findProgram('claude', { env: { PATH: `/nowhere:${path.join(home, 'tools')}` }, home, platform: 'darwin' })).toBe(onPath);
  });

  it('skips a file that cannot run and a folder with the same name', () => {
    const home = tempFolder();
    program(path.join(home, 'tools', 'claude'), 0o644);
    fs.mkdirSync(path.join(home, 'other', 'claude'), { recursive: true });
    const claude = program(path.join(home, '.claude', 'local', 'claude'));
    expect(findProgram('claude', { env: { PATH: `${path.join(home, 'tools')}:${path.join(home, 'other')}` }, home, platform: 'darwin' })).toBe(claude);
  });

  it('returns null when neither PATH nor a known folder has the program', () => {
    const home = tempFolder();
    expect(findProgram('claude', { env: { PATH: path.join(home, 'empty') }, home, platform: 'darwin', systemFolders: [] })).toBeNull();
  });
});
