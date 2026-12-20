// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProvider, findInstall } from '../provider-check.js';
import { noteOnce } from '../provider-help.js';

const folders: string[] = [];
afterEach(() => {
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
});

/** A machine whose only `program` prints `versionLine` for --version. */
function machineWith(program: 'claude' | 'codex', versionLine: string) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-start-')));
  folders.push(home);
  const file = path.join(home, '.local', 'bin', program);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho '${versionLine}'\n`, { mode: 0o755 });
  return { env: { PATH: '/usr/bin:/bin', HOME: home }, home, systemFolders: [] };
}

describe('whether a chat may start on the version found', () => {
  it('starts on the tested version with nothing to say', async () => {
    expect((await findInstall('claude', machineWith('claude', '2.1.335 (Claude Code)'))).chatStart).toEqual({ allowed: true });
  });

  it('refuses a version older than the oldest supported one, naming the version needed and how to update', async () => {
    const claude = await checkProvider('claude', machineWith('claude', '2.1.300 (Claude Code)'));
    expect(claude.judgement).toBe('too-old');
    expect(claude.chatStart).toEqual({
      allowed: false,
      message: 'Conduit needs Claude Code 2.1.332 or newer, and this computer has 2.1.300. To update, run `claude update` in a terminal, then start the chat again.',
    });
    expect(claude.help).toBe('Conduit needs Claude Code 2.1.332 or newer. To update, run `claude update` in a terminal.');
    const codex = await findInstall('codex', machineWith('codex', 'codex-cli 0.172.9'));
    expect(codex.chatStart).toMatchObject({ allowed: false, message: expect.stringMatching(/^Conduit needs Codex 0\.173\.0 or newer, and this computer has 0\.172\.9\./) });
  });

  it('starts on a newer, untested version with a quiet note', async () => {
    expect((await findInstall('claude', machineWith('claude', '2.2.0 (Claude Code)'))).chatStart).toEqual({
      allowed: true,
      note: 'Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335). If something in this chat looks wrong, this may be why.',
    });
  });

  it('starts with a note when the version cannot be read', async () => {
    expect((await findInstall('codex', machineWith('codex', 'codex-cli dev build'))).chatStart).toMatchObject({ allowed: true, note: expect.stringMatching(/could not read the Codex version/) });
  });

  it('shows the note for an untested version once, then again only for another version', () => {
    const start = { allowed: true as const, note: 'newer' };
    const first = noteOnce(start, 'claude', '2.2.0', []);
    expect(first).toEqual({ note: 'newer', shown: ['claude@2.2.0'] });
    expect(noteOnce(start, 'claude', '2.2.0', first.shown)).toEqual({ note: undefined, shown: ['claude@2.2.0'] });
    expect(noteOnce(start, 'codex', '2.2.0', first.shown).note).toBe('newer');
    expect(noteOnce(start, 'claude', '2.3.0', first.shown)).toEqual({ note: 'newer', shown: ['claude@2.2.0', 'claude@2.3.0'] });
    expect(noteOnce({ allowed: true }, 'claude', '2.1.335', [])).toEqual({ note: undefined, shown: [] });
  });

  it('does not ask a too-old program how it is signed in', async () => {
    const claude = await checkProvider('claude', machineWith('claude', '2.0.1 (Claude Code)'));
    expect(claude.signIn).toEqual({ state: 'unknown' });
  });
});
