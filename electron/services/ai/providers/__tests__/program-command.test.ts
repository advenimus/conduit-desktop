// @vitest-environment node
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawned = vi.hoisted(() => [] as { file: string; args: string[]; options: Record<string, unknown> }[]);

vi.mock('node:child_process', () => ({
  spawn: (file: string, args: string[], options: Record<string, unknown>) => {
    spawned.push({ file, args, options });
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      exitCode: null,
      kill: () => true,
    });
    return child;
  },
}));

import { programCommand } from '../program-command.js';
import { readCodexAccount } from '../codex-account-probe.js';
import { spawnProgram } from '../../../chats/chat-naming-run.js';

const NPM_CODEX = 'C:\\Users\\Jane Doe\\AppData\\Roaming\\npm\\codex.cmd';
const platform = process.platform;

describe('how a provider program is started', () => {
  it('runs an executable as it is, outside Windows .cmd files', () => {
    expect(programCommand('/opt/homebrew/bin/codex', ['app-server'], 'darwin')).toEqual({ file: '/opt/homebrew/bin/codex', args: ['app-server'], shell: false });
    expect(programCommand('C:\\Program Files\\codex\\codex.exe', ['app-server'], 'win32'))
      .toEqual({ file: 'C:\\Program Files\\codex\\codex.exe', args: ['app-server'], shell: false });
  });

  it('quotes a .cmd path with a space and every argument for cmd.exe', () => {
    expect(programCommand(NPM_CODEX, ['app-server', 'say "hi"'], 'win32'))
      .toEqual({ file: `"${NPM_CODEX}"`, args: ['"app-server"', '"say ""hi"""'], shell: true });
    expect(programCommand('C:\\npm\\CLAUDE.CMD', ['--version'], 'win32')).toMatchObject({ file: '"C:\\npm\\CLAUDE.CMD"', shell: true });
  });
});

describe('every provider call site on Windows', () => {
  beforeEach(() => {
    spawned.length = 0;
    Object.defineProperty(process, 'platform', { value: 'win32' });
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: platform });
  });

  it('starts the Codex sign-in probe with the quoted path', async () => {
    const answer = readCodexAccount(NPM_CODEX, {}, 10);
    expect(spawned[0]).toMatchObject({ file: `"${NPM_CODEX}"`, args: ['"app-server"'], options: { shell: true, windowsHide: true } });
    await answer;
  });

  it('starts a naming run with the quoted path', () => {
    spawnProgram(NPM_CODEX, ['exec', '-'], {}, 'C:\\tmp');
    expect(spawned[0]).toMatchObject({ file: `"${NPM_CODEX}"`, args: ['"exec"', '"-"'], options: { shell: true } });
  });
});
