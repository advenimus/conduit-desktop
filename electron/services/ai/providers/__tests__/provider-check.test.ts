// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkProvider } from '../provider-check.js';

interface StandIn {
  dir: string;
  executable: string;
  state(): { diverged: string | null; log: Array<Record<string, unknown>>; position: Record<string, number> };
  close(): void;
}
const { createClaudeStandIn, createCodexStandIn } = (await import('../../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): StandIn;
  createCodexStandIn(opts: { tapes: string[] }): StandIn;
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function track<T extends StandIn>(s: T): T {
  cleanups.push(() => s.close());
  return s;
}

function emptyHome(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-provider-home-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A machine where the only copy of the program is the stand-in, on PATH. */
function machine(standIn: StandIn, extra: Record<string, string> = {}) {
  return { env: { PATH: path.dirname(standIn.executable), HOME: emptyHome(), ...extra }, systemFolders: [] };
}

describe("checking the user's own Claude Code", () => {
  it('reports where it is, its version against the tested one, and the Claude subscription it is signed in with', async () => {
    const claude = track(createClaudeStandIn({ tapes: ['ask-allow-deny'] }));
    const status = await checkProvider('claude', machine(claude));
    expect(status).toMatchObject({
      program: 'claude',
      name: 'Claude',
      path: claude.executable,
      version: '2.1.335',
      testedVersion: '2.1.335',
      oldestVersion: '2.1.332',
      judgement: 'tested',
      signIn: { state: 'signed-in', method: 'subscription' },
      signInLabel: 'Claude subscription',
      chatStart: { allowed: true },
    });
    expect(claude.state().diverged).toBeNull();
  });

  it('can check the install alone, without asking the program how it is signed in', async () => {
    const claude = track(createClaudeStandIn({ tapes: ['ask-allow-deny'] }));
    const status = await checkProvider('claude', { ...machine(claude), signIn: false });
    expect(status).toMatchObject({ version: '2.1.335', signIn: { state: 'not-checked' }, signInLabel: 'Not checked yet', help: null });
    expect(claude.state().log).toEqual([]);
    const codex = track(createCodexStandIn({ tapes: ['account-read-chatgpt'] }));
    expect((await checkProvider('codex', { ...machine(codex), signIn: false })).signIn).toEqual({ state: 'not-checked' });
    expect(codex.state().log).toEqual([]);
  });

  it('starts no chat process to check the sign-in', async () => {
    const claude = track(createClaudeStandIn({ tapes: ['ask-allow-deny'] }));
    await checkProvider('claude', machine(claude));
    const state = claude.state();
    expect(state.log.map((e) => e.kind)).toEqual(['auth-status']);
    expect(state.position.segment).toBe(0);
  });

  it('runs the program without a stray API key from the parent environment', async () => {
    const home = emptyHome();
    const seen = path.join(home, 'env-seen');
    const claude = path.join(home, '.local', 'bin', 'claude');
    fs.mkdirSync(path.dirname(claude), { recursive: true });
    fs.writeFileSync(claude, `#!/bin/sh\nenv >> '${seen}'\necho '2.1.335 (Claude Code)'\n`, { mode: 0o755 });
    const status = await checkProvider('claude', {
      env: { PATH: '/usr/bin:/bin', HOME: home, ANTHROPIC_API_KEY: 'sk-ant-stray', CLAUDE_CODE_OAUTH_TOKEN: 'stray' },
      home,
      systemFolders: [],
    });
    expect(status.path).toBe(claude);
    const env = fs.readFileSync(seen, 'utf8');
    expect(env).toContain(`HOME=${home}`);
    expect(env).not.toMatch(/ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|stray/);
  });

  it('says how to use your own API key in Claude Code itself, never in Conduit', async () => {
    const claude = track(createClaudeStandIn({ tapes: ['ask-allow-deny'] }));
    const status = await checkProvider('claude', machine(claude));
    expect(status.ownKeyHelp).toBe(
      'To use your own Anthropic API key instead, run `claude auth login --console` in a terminal. Claude Code keeps the key; Conduit never sees it.',
    );
  });

  it("shows the user's own Anthropic API key, signed in inside Claude Code, as the active method", async () => {
    const claude = track(createClaudeStandIn({ tapes: ['api-key-sign-in'] }));
    const status = await checkProvider('claude', machine(claude));
    expect(status).toMatchObject({ signIn: { state: 'signed-in', method: 'api-key' }, signInLabel: 'Anthropic API key', help: null, ownKeyHelp: null });
    expect(JSON.stringify(status)).not.toMatch(/<email>|<org id>|<organisation>/);
  });

  it('never passes on the email or organisation the program reports', async () => {
    const claude = track(createClaudeStandIn({ tapes: ['ask-allow-deny'] }));
    const status = await checkProvider('claude', machine(claude));
    expect(JSON.stringify(status)).not.toMatch(/<email>|<org id>|<organisation>/);
  });

  it('shows install help when no copy is found', async () => {
    const status = await checkProvider('claude', { env: { PATH: '' }, home: emptyHome(), systemFolders: [] });
    expect(status).toMatchObject({ path: null, version: null, judgement: 'missing', signIn: { state: 'unknown' } });
    expect(status.help).toMatch(/Install Claude Code/);
    expect(status.ownKeyHelp).toBeNull();
    expect(status.chatStart).toEqual({ allowed: false, message: expect.stringMatching(/Claude Code is not installed/) });
  });
});

describe("checking the user's own Codex", () => {
  it('reports where it is, its version, and the ChatGPT plan it is signed in with', async () => {
    const codex = track(createCodexStandIn({ tapes: ['account-read-chatgpt'] }));
    const status = await checkProvider('codex', machine(codex));
    expect(status).toMatchObject({
      program: 'codex',
      name: 'Codex',
      path: codex.executable,
      version: '0.173.0',
      judgement: 'tested',
      signIn: { state: 'signed-in', method: 'subscription' },
      signInLabel: 'ChatGPT plan',
      help: null,
      ownKeyHelp:
        'To use your own OpenAI API key instead, run `printenv OPENAI_API_KEY | codex login --with-api-key` in a terminal where the key is set. Codex keeps the key; Conduit never sees it.',
    });
    expect(JSON.stringify(status)).not.toMatch(/<email>|<user id>/);
    expect(codex.state().diverged).toBeNull();
  });

  it("shows the user's own OpenAI API key, signed in inside Codex, as the active method", async () => {
    const codex = track(createCodexStandIn({ tapes: ['account-read-api-key'] }));
    const status = await checkProvider('codex', machine(codex));
    expect(status).toMatchObject({ signIn: { state: 'signed-in', method: 'api-key' }, signInLabel: 'OpenAI API key', help: null, ownKeyHelp: null });
    expect(codex.state().diverged).toBeNull();
  });

  it('runs Codex without a stray OpenAI key from the parent environment', async () => {
    const home = emptyHome();
    const seen = path.join(home, 'env-seen');
    const codex = path.join(home, '.local', 'bin', 'codex');
    fs.mkdirSync(path.dirname(codex), { recursive: true });
    fs.writeFileSync(codex, `#!/bin/sh\nenv >> '${seen}'\necho 'codex-cli 0.173.0'\n`, { mode: 0o755 });
    const status = await checkProvider('codex', {
      env: { PATH: '/usr/bin:/bin', HOME: home, OPENAI_API_KEY: 'sk-stray', CODEX_API_KEY: 'stray', CODEX_ACCESS_TOKEN: 'stray' },
      home,
      systemFolders: [],
    });
    expect(status.path).toBe(codex);
    const env = fs.readFileSync(seen, 'utf8');
    expect(env.match(/^HOME=/gm)?.length).toBeGreaterThanOrEqual(2);
    expect(env).not.toMatch(/OPENAI_API_KEY|CODEX_API_KEY|CODEX_ACCESS_TOKEN|stray/);
  });

  it('reports a Codex with no working sign-in as signed out, with help to sign in', async () => {
    const codex = track(createCodexStandIn({ tapes: ['account-read-signed-out'] }));
    const status = await checkProvider('codex', machine(codex));
    expect(status.signIn).toEqual({ state: 'signed-out' });
    expect(status.help).toMatch(/codex login/);
    expect(codex.state().diverged).toBeNull();
  });
});
