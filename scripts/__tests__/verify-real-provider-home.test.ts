// @vitest-environment node
import * as childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const { installRealProviderHome } = (await import('../verify/lib/real-provider-home.mjs' as string)) as {
  installRealProviderHome(cp: typeof childProcess, home: string | undefined, record?: unknown[]): boolean;
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

const freshChildProcess = () => ({ ...childProcess }) as typeof childProcess;

/** A folder holding a `claude` and a `codex` that print the HOME they were started with. */
function fakeProviders(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-real-home-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['claude', 'codex', 'other']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '#!/bin/sh\nprintf "%s" "$HOME"\n');
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

describe('the launcher real-provider home switch', () => {
  it('starts Claude Code and Codex with the given home, through every child_process call the app uses', async () => {
    const dir = fakeProviders();
    const cp = freshChildProcess();
    const record: Array<{ program: string; command: string; args: string[] }> = [];
    expect(installRealProviderHome(cp, '/Users/owner', record)).toBe(true);
    const deviceEnv = { PATH: '/usr/bin:/bin', HOME: '/tmp/cv-device/home' };

    expect(cp.execFileSync(path.join(dir, 'claude'), ['--version'], { encoding: 'utf8', env: deviceEnv })).toBe('/Users/owner');
    const { stdout } = await promisify(cp.execFile)(path.join(dir, 'codex'), ['login', 'status'], { env: deviceEnv });
    expect(stdout).toBe('/Users/owner');
    expect(cp.spawnSync(path.join(dir, 'codex'), { encoding: 'utf8', env: deviceEnv }).stdout).toBe('/Users/owner');
    const spawned = cp.spawn(path.join(dir, 'claude'), [], { env: deviceEnv });
    const out = await new Promise<string>((resolve) => {
      let text = '';
      spawned.stdout.on('data', (b: Buffer) => { text += b; });
      spawned.on('close', () => resolve(text));
    });
    expect(out).toBe('/Users/owner');

    expect(record.map((r) => [r.program, r.args])).toEqual([
      ['claude', ['--version']],
      ['codex', ['login', 'status']],
      ['codex', []],
      ['claude', []],
    ]);
    expect(deviceEnv.HOME).toBe('/tmp/cv-device/home');
  });

  it('leaves every other program on the device home', () => {
    const dir = fakeProviders();
    const cp = freshChildProcess();
    installRealProviderHome(cp, '/Users/owner');
    expect(cp.execFileSync(path.join(dir, 'other'), [], { encoding: 'utf8', env: { HOME: '/tmp/cv-device/home' } })).toBe('/tmp/cv-device/home');
  });

  it('gives a provider started with no options the home on top of the process environment', () => {
    const dir = fakeProviders();
    const cp = freshChildProcess();
    installRealProviderHome(cp, '/Users/owner');
    expect(String(cp.execFileSync(path.join(dir, 'claude')))).toBe('/Users/owner');
  });

  it('changes nothing for a device launched without the switch', () => {
    const cp = freshChildProcess();
    const spawn = cp.spawn;
    expect(installRealProviderHome(cp, undefined)).toBe(false);
    expect(cp.spawn).toBe(spawn);
  });
});
