import { describe, expect, it } from 'vitest';
import {
  CLAUDE_NAMING_MODEL,
  CLAUDE_NAMING_SETTINGS,
  claudeNamingArgs,
  claudeNamingReply,
  CODEX_NAMING_MODELS,
  codexNamingArgs,
  codexNamingChoice,
  codexNamingReply,
} from '../chat-naming-commands.js';
import { CODEX_TOOLS_OFF } from '../../ai/codex/codex-chat-settings.js';

const FILES = { instructions: '/data/chats/naming/instructions.md', settings: '/data/chats/naming/claude-settings.json' };

const valueAfter = (args: readonly string[], flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};

describe('the Claude Code command that names a chat', () => {
  const args = claudeNamingArgs(FILES);

  it('runs once in print mode on the Haiku alias and answers in JSON', () => {
    expect(args[0]).toBe('-p');
    expect(CLAUDE_NAMING_MODEL).toBe('haiku');
    expect(valueAfter(args, '--model')).toBe('haiku');
    expect(valueAfter(args, '--output-format')).toBe('json');
  });

  it('gives Claude Code no tools, no MCP server, no settings of the user and no saved session', () => {
    expect(valueAfter(args, '--tools')).toBe('');
    expect(valueAfter(args, '--setting-sources')).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(args).not.toContain('--mcp-config');
    expect(args).toContain('--no-session-persistence');
    expect(valueAfter(args, '--settings')).toBe(FILES.settings);
    expect(JSON.parse(CLAUDE_NAMING_SETTINGS)).toEqual({ disableClaudeAiConnectors: true });
    expect(args.some((a) => /allowed-?tools|dangerously|permission-mode|resume|continue/i.test(a))).toBe(false);
  });

  it('reads its instructions from a file and the message from its input, never from its arguments', () => {
    expect(valueAfter(args, '--system-prompt-file')).toBe(FILES.instructions);
    expect(args).toHaveLength(15);
  });

  it("reads the title from Claude Code's result, and nothing from an error", () => {
    expect(claudeNamingReply('{"type":"result","subtype":"success","is_error":false,"result":"Backup failure on db-01"}')).toBe('Backup failure on db-01');
    expect(claudeNamingReply('{"type":"result","subtype":"success","is_error":true,"result":"Not logged in"}')).toBeNull();
    expect(claudeNamingReply('{"type":"result","subtype":"error_max_turns","is_error":false,"result":"x"}')).toBeNull();
    expect(claudeNamingReply('not json')).toBeNull();
    expect(claudeNamingReply('{"type":"result","subtype":"success","is_error":false,"result":42}')).toBeNull();
  });
});

describe('the Codex command that names a chat', () => {
  const args = codexNamingArgs({ cwd: '/data/chats/naming', instructionsFile: FILES.instructions, model: 'gpt-6-luna', effort: 'low' });

  it('runs one ephemeral exec in a read-only sandbox, in the naming folder, without the user config or rules', () => {
    expect(args[0]).toBe('exec');
    for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--json']) expect(args).toContain(flag);
    expect(valueAfter(args, '--sandbox')).toBe('read-only');
    expect(valueAfter(args, '--cd')).toBe('/data/chats/naming');
    expect(args.at(-1)).toBe('-');
    expect(args.some((a) => /dangerously|approve-for-me|full-auto|workspace-write|--trust\b|--add-dir|mcp_servers/.test(a))).toBe(false);
  });

  it('turns off every tool and user addition a Codex chat turns off', () => {
    const after = (flag: string) => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []));
    const features = Object.entries(CODEX_TOOLS_OFF).filter(([key]) => key.startsWith('features.'));
    const others = Object.entries(CODEX_TOOLS_OFF).filter(([key]) => !key.startsWith('features.'));
    expect(features.every(([, value]) => value === false)).toBe(true);
    expect(after('--disable')).toEqual(features.map(([key]) => key.slice('features.'.length)));
    expect(after('-c')).toEqual(expect.arrayContaining(others.map(([key, value]) => `${key}=${JSON.stringify(value)}`)));
  });

  it('runs on the model and effort picked, with its own instructions in place of Codex\'s', () => {
    expect(valueAfter(args, '--model')).toBe('gpt-6-luna');
    expect(args).toContain('model_reasoning_effort="low"');
    expect(args).toContain(`model_instructions_file=${JSON.stringify(FILES.instructions)}`);
  });

  it("leaves the model and effort to Codex when there is none to pick", () => {
    const plain = codexNamingArgs({ cwd: '/n', instructionsFile: '/n/i.md', model: null, effort: null });
    expect(plain).not.toContain('--model');
    expect(plain.some((a) => a.startsWith('model_reasoning_effort'))).toBe(false);
  });

  it("reads the title from Codex's last agent message of a completed turn, and nothing from a failed one", () => {
    const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n');
    const message = (text: string) => ({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } });
    expect(codexNamingReply(lines({ type: 'thread.started', thread_id: 't' }, { type: 'turn.started' }, message('Backup failure on db-01'), { type: 'turn.completed', usage: {} }))).toBe('Backup failure on db-01');
    expect(codexNamingReply(lines({ type: 'turn.started' }, message('half'), { type: 'turn.failed', error: { message: 'x' } }))).toBeNull();
    expect(codexNamingReply(lines({ type: 'turn.started' }, message('no end')))).toBeNull();
    expect(codexNamingReply(`${lines(message('Kept'), { type: 'turn.completed' })}\nnot json`)).toBe('Kept');
  });
});

describe('the Codex model that names a chat', () => {
  const luna = { value: 'gpt-6-luna', label: 'gpt-6-luna', efforts: ['low', 'medium', 'high'] as const };
  const sol = { value: 'gpt-6.1-sol', label: 'gpt-6.1-sol', efforts: ['medium', 'high'] as const };

  it('is the first small model the installed Codex offers, at low effort', () => {
    expect(CODEX_NAMING_MODELS[0]).toBe('gpt-6-luna');
    expect(codexNamingChoice([sol, luna], 'gpt-6.1-sol')).toEqual({ model: 'gpt-6-luna', effort: 'low' });
  });

  it("falls back to the chat's own model when Codex offers no small one, at low effort only if it takes it", () => {
    expect(codexNamingChoice([sol], 'gpt-6.1-sol')).toEqual({ model: 'gpt-6.1-sol', effort: null });
    expect(codexNamingChoice([{ value: 'gpt-7', label: 'gpt-7' }], 'gpt-7')).toEqual({ model: 'gpt-7', effort: 'low' });
    expect(codexNamingChoice([sol], null)).toEqual({ model: null, effort: null });
  });

  it("uses the tested catalog while Codex has not listed its models", () => {
    expect(codexNamingChoice([], null)).toEqual({ model: 'gpt-6-luna', effort: 'low' });
  });
});
