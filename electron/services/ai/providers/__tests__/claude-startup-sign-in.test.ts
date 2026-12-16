// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeStartupSignIn } from '../claude-startup-sign-in.js';
import { signInLabel } from '../sign-in.js';

interface ClaudeStandIn { executable: string; state(): { diverged: string | null }; close(): void }
const { createClaudeStandIn } = (await import('../../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): ClaudeStandIn;
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

async function* onePrompt(text: string, open: Promise<void>): AsyncIterable<SDKUserMessage> {
  yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage;
  await open;
}

describe("the sign-in method a Claude chat's start-up shows (provider stand-ins)", () => {
  it('shows the Claude subscription the recorded chat ran on', async () => {
    const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'] });
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-')));
    cleanups.push(() => standIn.close(), () => fs.rmSync(cwd, { recursive: true, force: true }));
    let close!: () => void;
    const open = new Promise<void>((resolve) => (close = resolve));
    const q = query({
      prompt: onePrompt('Call the echo tool with the text "hello".', open),
      options: {
        pathToClaudeCodeExecutable: standIn.executable,
        cwd,
        env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', TMPDIR: os.tmpdir() },
        settingSources: [],
        tools: [],
        strictMcpConfig: true,
        settings: { disableClaudeAiConnectors: true },
        includePartialMessages: true,
        permissionMode: 'default',
        canUseTool: async (_name, input) => ({ behavior: 'allow', updatedInput: input }),
        mcpServers: { conduit: { type: 'stdio', command: process.execPath, args: ['-e', ''] } },
      },
    });

    const signIn = new ClaudeStartupSignIn();
    const shown: string[] = [];
    const show = (changed: ReturnType<ClaudeStartupSignIn['observe']>) => {
      if (changed) shown.push(signInLabel('claude', changed));
    };
    show(signIn.account(await q.accountInfo()));
    // Read to the end, so the process has exited before its stand-in's folder goes.
    for await (const msg of q) {
      show(signIn.observe(msg));
      if (msg.type === 'result') close();
    }

    expect(shown).toEqual(['Claude subscription']);
    expect(signIn.current()).toEqual({ state: 'signed-in', method: 'subscription' });
    expect(standIn.state().diverged).toBeNull();
  });
});

describe('what the start-up sign-in reports, message by message', () => {
  it('reports an API key the init message names, even before the account answers', () => {
    const signIn = new ClaudeStartupSignIn();
    expect(signIn.observe({ type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' })).toEqual({ state: 'signed-in', method: 'api-key' });
    expect(signIn.account({ apiProvider: 'firstParty' })).toBeNull();
  });

  it('reports again only when the method changes', () => {
    const signIn = new ClaudeStartupSignIn();
    expect(signIn.account({ apiProvider: 'firstParty' })).toEqual({ state: 'signed-in', method: 'other' });
    expect(signIn.observe({ type: 'system', subtype: 'init', apiKeySource: 'none' })).toBeNull();
    expect(signIn.observe({ type: 'result', credential_expires_at: '2026-12-31T00:00:00.000Z' })).toEqual({ state: 'signed-in', method: 'subscription' });
    expect(signIn.observe({ type: 'result', credential_expires_at: '2026-12-31T00:00:00.000Z' })).toBeNull();
    expect(signIn.observe({ type: 'assistant' })).toBeNull();
  });
});
