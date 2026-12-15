// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClaudeStandIn, createCodexStandIn, standInTitle } from '../../../../scripts/provider-stand-ins/stand-in.mjs';
import { claudeNamingArgs, claudeNamingReply, codexNamingArgs, codexNamingReply } from '../chat-naming-commands.js';
import { runOneShot } from '../chat-naming-run.js';
import { cleanTitle } from '../chat-title.js';

const MESSAGE = 'Why did the nightly backup on db-01 fail?';

let dir: string;
let files: { instructions: string; settings: string };

const run = (executable: string, args: string[]) =>
  runOneShot({ executable, args, env: { PATH: process.env.PATH ?? '', HOME: dir }, cwd: dir, input: MESSAGE, timeoutMs: 10_000 });

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-naming-stand-in-')));
  files = { instructions: path.join(dir, 'instructions.md'), settings: path.join(dir, 'claude-settings.json') };
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the stand-ins answer the naming run', () => {
  it('Claude: the exact naming command gets a title made from the message, and no recorded process is used', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude') });
    const title = cleanTitle(claudeNamingReply(await run(standIn.executable, claudeNamingArgs(files))) ?? '');
    expect(title).toBe(standInTitle(MESSAGE));
    expect(title).toBe('Why did the nightly backup (named)');
    const state = standIn.state();
    expect(state.diverged).toBeNull();
    expect(state.position.segment).toBe(0);
    expect(state.log).toEqual([{ kind: 'name', args: claudeNamingArgs(files), prompt: MESSAGE }]);
  });

  it('Codex: the exact naming command gets the same title, and no recorded process is used', async () => {
    const standIn = createCodexStandIn({ tapes: ['stream-reply'], dir: path.join(dir, 'codex') });
    const args = codexNamingArgs({ cwd: dir, instructionsFile: files.instructions, model: 'gpt-6-luna', effort: 'low' });
    expect(cleanTitle(codexNamingReply(await run(standIn.executable, args)) ?? '')).toBe(standInTitle(MESSAGE));
    expect(standIn.state()).toMatchObject({ diverged: null, position: { tape: 0 }, log: [{ kind: 'name', args, prompt: MESSAGE }] });
  });

  it('fails a naming run that could reach a tool, loudly', async () => {
    const claude = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude') });
    const loose = claudeNamingArgs(files).filter((a, i, all) => a !== '--tools' && all[i - 1] !== '--tools');
    await expect(run(claude.executable, loose)).rejects.toThrow('it exited with 3');
    expect(claude.state().diverged).toContain('no tools');

    const codex = createCodexStandIn({ tapes: ['stream-reply'], dir: path.join(dir, 'codex') });
    const shell = codexNamingArgs({ cwd: dir, instructionsFile: files.instructions, model: null, effort: null }).filter((a, i, all) => a !== 'shell_tool' && !(a === '--disable' && all[i + 1] === 'shell_tool'));
    await expect(run(codex.executable, shell)).rejects.toThrow('it exited with 3');
    expect(codex.state().diverged).toContain('shell_tool');
  });

  it('holds the reply until released, so a scenario can act while the name is made', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'], dir: path.join(dir, 'claude'), holdName: true });
    let done = false;
    const reply = run(standIn.executable, claudeNamingArgs(files)).then((out) => {
      done = true;
      return out;
    });
    await expect.poll(() => standIn.state().log.some((e) => e.kind === 'name-held')).toBe(true);
    expect(done).toBe(false);
    standIn.releaseName();
    expect(cleanTitle(claudeNamingReply(await reply) ?? '')).toBe(standInTitle(MESSAGE));
  });
});
