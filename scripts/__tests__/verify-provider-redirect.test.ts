// @vitest-environment node
import * as childProcess from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const { installProviderRedirect, providerOf } = (await import('../verify/lib/provider-redirect.mjs' as string)) as {
  installProviderRedirect(cp: typeof childProcess, binDir: string | undefined, record?: unknown[], pty?: { spawn(file: string, args: string[], opts: unknown): unknown }): boolean;
  providerOf(command: string): string | null;
};
const { createClaudeStandIn, createCodexStandIn } = (await import('../provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[]; dir?: string }): { dir: string; close(): void };
  createCodexStandIn(opts: { tapes: string[]; dir?: string }): { dir: string; close(): void };
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

/** A copy of node:child_process to patch, so the test process's own module stays as it is. */
const freshChildProcess = () => ({ ...childProcess }) as typeof childProcess;

describe('the launcher provider switch', () => {
  it('knows the provider programs by name, whatever their folder or extension', () => {
    expect(['/opt/homebrew/bin/codex', '/Users/x/.local/bin/claude', 'claude', 'C:\\bin\\codex.exe'].map((c) => providerOf(c.replaceAll('\\', '/')))).toEqual(['codex', 'claude', 'claude', 'codex']);
    expect(providerOf('/usr/bin/git')).toBeNull();
    expect(providerOf('claude-helper')).toBeNull();
  });

  it('starts the stand-ins in place of the user\'s Claude Code and Codex, through every child_process call the app uses', async () => {
    const claude = createClaudeStandIn({ tapes: ['mode-ask'] });
    cleanups.push(() => claude.close());
    createCodexStandIn({ tapes: ['stream-reply'], dir: claude.dir });
    const cp = freshChildProcess();
    const record: Array<{ program: string; command: string }> = [];
    expect(installProviderRedirect(cp, path.join(claude.dir, 'bin'), record)).toBe(true);

    expect(cp.execFileSync('/Users/someone/.local/bin/claude', ['--version'], { encoding: 'utf8' })).toBe('2.1.335 (Claude Code)\n');
    const { stdout } = await promisify(cp.execFile)('/opt/homebrew/bin/codex', ['--version']);
    expect(stdout).toBe('codex-cli 0.173.0\n');
    expect(cp.spawnSync('codex', ['--version'], { encoding: 'utf8' }).stdout).toBe('codex-cli 0.173.0\n');
    expect(record.map((r) => [r.program, r.command])).toEqual([
      ['claude', '/Users/someone/.local/bin/claude'],
      ['codex', '/opt/homebrew/bin/codex'],
      ['codex', 'codex'],
    ]);
    expect(cp.execFileSync('/bin/echo', ['other programs run as they are'], { encoding: 'utf8' })).toBe('other programs run as they are\n');
  });

  it('starts the stand-ins in place of a provider started in a terminal pane (node-pty)', () => {
    const claude = createClaudeStandIn({ tapes: ['mode-ask'] });
    cleanups.push(() => claude.close());
    const started: Array<[string, string[]]> = [];
    const pty = { spawn: (file: string, args: string[], _opts: unknown) => { started.push([file, args]); return 'pty'; } };
    const record: Array<{ program: string; command: string; args: string[] }> = [];
    expect(installProviderRedirect(freshChildProcess(), path.join(claude.dir, 'bin'), record, pty)).toBe(true);

    expect(pty.spawn('/Users/someone/.local/bin/claude', [], {})).toBe('pty');
    pty.spawn('/bin/zsh', ['-l'], {});
    expect(started).toEqual([[path.join(claude.dir, 'bin', 'claude'), []], ['/bin/zsh', ['-l']]]);
    expect(record).toEqual([{ program: 'claude', command: '/Users/someone/.local/bin/claude', args: [], terminal: true }]);
    expect(pty.spawn.name).toBe('redirectProvider');
  });

  it('refuses a provider the device has no stand-in for', () => {
    const claude = createClaudeStandIn({ tapes: ['mode-ask'] });
    cleanups.push(() => claude.close());
    const cp = freshChildProcess();
    installProviderRedirect(cp, path.join(claude.dir, 'bin'));
    expect(() => cp.execFileSync('codex', ['--version'])).toThrow('This test device has no codex stand-in');
  });

  it('changes nothing for a device launched without stand-ins', () => {
    const cp = freshChildProcess();
    const spawn = cp.spawn;
    expect(installProviderRedirect(cp, undefined)).toBe(false);
    expect(cp.spawn).toBe(spawn);
  });
});
