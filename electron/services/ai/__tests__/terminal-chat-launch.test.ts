// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { terminalChatLaunch } from '../terminal-chat-launch.js';
import { findInstall } from '../providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A folder with a fake `program` that prints `version`, as the user's own install would. */
function installed(program: 'claude' | 'codex', version: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-terminal-chat-')));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, program), `#!/bin/sh\necho "${version}"\n`, { mode: 0o755 });
  return dir;
}

function launchFrom(dir: string, parentEnv: Record<string, string>, tokens = new AgentSessionTokens()) {
  const env = { PATH: dir, HOME: dir, ...parentEnv };
  return terminalChatLaunch.bind(null, {
    findInstall: (program) => findInstall(program, { env, home: dir, systemFolders: [] }),
    tokens,
  });
}

describe.skipIf(process.platform === 'win32')('starting a terminal chat', () => {
  it('runs the install the check found, by its full path, with the environment built for the provider and a terminal chat token', async () => {
    const dir = installed('claude', '2.1.335 (Claude Code)');
    const tokens = new AgentSessionTokens();
    const stray = { ANTHROPIC_API_KEY: 'stray-key-for-test', CLAUDE_CODE_OAUTH_TOKEN: 'stray-token-for-test', LANG: 'en_CA.UTF-8' };
    const launch = await launchFrom(dir, stray, tokens)('claude-code');

    expect(launch.command).toBe(path.join(dir, 'claude'));
    expect(launch.args).toEqual([]);
    expect(launch.env).toEqual({ PATH: dir, HOME: dir, LANG: 'en_CA.UTF-8', CONDUIT_AGENT_TOKEN: expect.any(String) });
    expect(tokens.holderOf(launch.env.CONDUIT_AGENT_TOKEN)).toEqual({ kind: 'terminal', name: 'Claude terminal chat' });
    launch.release();
    expect(tokens.holderOf(launch.env.CONDUIT_AGENT_TOKEN)).toBeNull();
  });

  it('names a Codex terminal chat after Codex', async () => {
    const tokens = new AgentSessionTokens();
    const launch = await launchFrom(installed('codex', 'codex-cli 0.173.0'), {}, tokens)('codex');
    expect(path.basename(launch.command)).toBe('codex');
    expect(tokens.holderOf(launch.env.CONDUIT_AGENT_TOKEN)).toEqual({ kind: 'terminal', name: 'Codex terminal chat' });
  });

  it('refuses with the install check message, and issues no token, when the program is missing or too old', async () => {
    const issued: string[] = [];
    const tokens = new AgentSessionTokens();
    const forTerminalChat = tokens.forTerminalChat.bind(tokens);
    tokens.forTerminalChat = (name) => {
      issued.push(name);
      return forTerminalChat(name);
    };
    const empty = installed('codex', '0.173.0');
    await expect(launchFrom(empty, {}, tokens)('claude-code')).rejects.toThrow('Claude Code is not installed on this computer.');
    await expect(launchFrom(installed('claude', '2.0.1'), {}, tokens)('claude-code')).rejects.toThrow('Conduit needs Claude Code 2.1.332 or newer');
    expect(issued).toEqual([]);
  });
});
