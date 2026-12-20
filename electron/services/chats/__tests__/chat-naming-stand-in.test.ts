// @vitest-environment node
// The app's naming runs against the provider stand-ins: the exact Claude command and the Codex naming
// app-server, through the real runners. A run whose model makes a call is killed and keeps no reply.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClaudeStandIn, createCodexStandIn, standInProcesses, standInTitle } from '../../../../scripts/provider-stand-ins/stand-in.mjs';
import { claudeNamingArgs, claudeNamingReader, codexNamingLaunchArgs } from '../chat-naming-commands.js';
import { NamingStopped, runOneShot } from '../chat-naming-run.js';
import { runCodexNaming } from '../codex-naming-run.js';
import { cleanTitle } from '../chat-title.js';

const MESSAGE = 'Why did the nightly backup on db-01 fail?';

let dir: string;
let files: { instructions: string; settings: string };

const env = () => ({ PATH: process.env.PATH ?? '', HOME: dir });
const claudeRun = (executable: string, args = claudeNamingArgs(files)) =>
  runOneShot({ executable, args, env: env(), cwd: dir, input: MESSAGE, timeoutMs: 10_000, read: claudeNamingReader() });
const codexRun = (executable: string) => runCodexNaming({ executable, env: env(), cwd: dir, text: MESSAGE, chatModel: null, chatChoices: [], timeoutMs: 10_000 });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const pidOf = (log: Array<Record<string, unknown>>) => Number(log.find((e) => e.kind === 'name')?.pid);

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-naming-stand-in-')));
  files = { instructions: path.join(dir, 'instructions.md'), settings: path.join(dir, 'claude-settings.json') };
});

// A naming run settles as soon as it has its answer and stops its program, which may still be exiting.
afterEach(async () => {
  await expect.poll(() => standInProcesses(dir)).toEqual([]);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the stand-ins answer the naming run', () => {
  it('Claude: the exact naming command gets a title made from the message, and no recorded process is used', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude') });
    const title = cleanTitle((await claudeRun(standIn.executable)) ?? '');
    expect(title).toBe(standInTitle(MESSAGE));
    expect(title).toBe('Named Why did the nightly');
    const state = standIn.state();
    expect(state.diverged).toBeNull();
    expect(state.position.segment).toBe(0);
    expect(state.log.map((e) => e.kind)).toEqual(['name', 'name-replied']);
    expect(state.log[0]).toMatchObject({ args: claudeNamingArgs(files), prompt: MESSAGE });
  });

  it('Codex: the naming app-server gets the same title on one ephemeral thread, and no recorded process is used', async () => {
    const standIn = createCodexStandIn({ tapes: ['stream-reply'], dir: path.join(dir, 'codex') });
    expect(cleanTitle((await codexRun(standIn.executable)) ?? '')).toBe(standInTitle(MESSAGE));
    const state = standIn.state();
    expect(state).toMatchObject({ diverged: null, position: { tape: 0 } });
    expect(state.log.filter((e) => e.kind === 'name')).toEqual([expect.objectContaining({ args: codexNamingLaunchArgs(), prompt: MESSAGE })]);
    expect(state.log.find((e) => e.kind === 'name-thread')?.params).toMatchObject({ ephemeral: true, experimentalRawEvents: true, approvalPolicy: 'never', model: 'gpt-6-luna' });
  });

  it('fails a naming run that could reach a tool, loudly', async () => {
    const claude = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude') });
    const loose = claudeNamingArgs(files).filter((a, i, all) => a !== '--tools' && all[i - 1] !== '--tools');
    await expect(claudeRun(claude.executable, loose)).rejects.toThrow('it exited with 3');
    expect(claude.state().diverged).toContain('no tools');
  });

  it('holds the reply until released, so a scenario can act while the name is made', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude'), holdName: true });
    let done = false;
    const reply = claudeRun(standIn.executable).then((out) => {
      done = true;
      return out;
    });
    await expect.poll(() => standIn.state().log.some((e) => e.kind === 'name-held')).toBe(true);
    expect(done).toBe(false);
    standIn.releaseName();
    expect(cleanTitle((await reply) ?? '')).toBe(standInTitle(MESSAGE));
  });
});

describe('a naming run whose model makes a call', () => {
  it('Claude: is killed at the tool use, and the reply it would give after is never used', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude'), nameToolCall: true });
    await expect(claudeRun(standIn.executable)).rejects.toThrow(NamingStopped);
    const log = standIn.state().log;
    await expect.poll(() => alive(pidOf(log))).toBe(false);
    expect(standIn.state().log.map((e) => e.kind)).toEqual(['name', 'name-tool-call']);
  });

  it('Codex: is killed at the call, and the reply it would give after is never used', async () => {
    const standIn = createCodexStandIn({ tapes: ['stream-reply'], dir: path.join(dir, 'codex'), nameToolCall: true });
    await expect(codexRun(standIn.executable)).rejects.toThrow(NamingStopped);
    await expect.poll(() => alive(pidOf(standIn.state().log))).toBe(false);
    expect(standIn.state().log.filter((e) => typeof e.kind === 'string' && String(e.kind).startsWith('name')).map((e) => e.kind)).toEqual(['name-thread', 'name', 'name-tool-call']);
  });
});
