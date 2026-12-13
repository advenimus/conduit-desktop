// @vitest-environment node
import * as childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const { installFakeTouchId } = (await import('../verify/lib/fake-touch-id.mjs' as string)) as {
  installFakeTouchId(cp: typeof childProcess, answer: string | undefined): { answer: string; prompts: { reason: string | null }[] } | null;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const freshChildProcess = () => ({ ...childProcess }) as typeof childProcess;

describe('the launcher Touch ID switch', () => {
  it('changes nothing when the switch is not set', () => {
    const cp = freshChildProcess();
    const before = cp.execFile;
    expect(installFakeTouchId(cp, undefined)).toBeNull();
    expect(cp.execFile).toBe(before);
  });

  it('answers the Touch ID helper as the real one does, records each prompt, and builds no helper', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-touch-id-'));
    dirs.push(dir);
    const cp = freshChildProcess();
    const state = installFakeTouchId(cp, 'success')!;
    const run = promisify(cp.execFile);
    const helper = path.join(dir, 'conduit-auth');
    await run('swiftc', ['-O', path.join(dir, 'conduit-auth.swift'), '-o', helper, '-framework', 'LocalAuthentication']);
    expect(fs.existsSync(helper)).toBe(true);
    expect((await run(helper, ['check'])).stdout).toBe('available\n');
    expect((await run(helper, ['auth', 'Unlock your trusted Conduit vaults'])).stdout).toBe('success\n');
    expect(state.prompts).toEqual([{ reason: 'Unlock your trusted Conduit vaults' }]);

    state.answer = 'cancelled';
    await expect(run(helper, ['auth', 'again'])).rejects.toMatchObject({ code: 1, stdout: 'cancelled\n' });
    expect(state.prompts).toHaveLength(2);
  });

  it('runs every other program as usual', async () => {
    const cp = freshChildProcess();
    installFakeTouchId(cp, 'success');
    const { stdout } = await promisify(cp.execFile)(process.execPath, ['-e', 'process.stdout.write("real")']);
    expect(stdout).toBe('real');
  });
});
