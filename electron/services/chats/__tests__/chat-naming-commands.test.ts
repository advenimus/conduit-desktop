import { describe, expect, it } from 'vitest';
import {
  CLAUDE_NAMING_MODEL,
  CLAUDE_NAMING_SETTINGS,
  claudeNamingArgs,
  claudeNamingReader,
  claudeNamingStep,
  CODEX_NAMING_MODELS,
  CODEX_NAMING_PROFILE,
  codexNamingChoice,
  codexNamingLaunchArgs,
  codexNamingStep,
  codexNamingThread,
  codexNamingThreadProblems,
  NAMING_INSTRUCTIONS,
  NamingRefused,
} from '../chat-naming-commands.js';
import { CODEX_TOOLS_OFF } from '../../ai/codex/codex-chat-settings.js';

const FILES = { instructions: '/data/chats/naming/instructions.md', settings: '/data/chats/naming/claude-settings.json' };

const valueAfter = (args: readonly string[], flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};
const line = (o: object) => JSON.stringify(o);
const init = (over: object = {}) => line({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], ...over });
const said = (...content: object[]) => line({ type: 'assistant', message: { content } });
const result = (over: object = {}) => line({ type: 'result', subtype: 'success', is_error: false, result: 'Backup failure on db-01', ...over });

describe('the Claude Code run that names a chat', () => {
  const args = claudeNamingArgs(FILES);

  it('runs once in print mode on the Haiku alias, streaming every message it makes', () => {
    expect(args[0]).toBe('-p');
    expect(CLAUDE_NAMING_MODEL).toBe('haiku');
    expect(valueAfter(args, '--model')).toBe('haiku');
    expect(valueAfter(args, '--output-format')).toBe('stream-json');
    expect(args).toContain('--verbose');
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
    expect(args).toHaveLength(16);
  });

  it("takes the title from Claude Code's result after a bare start", () => {
    const read = claudeNamingReader();
    expect([init(), said({ type: 'thinking', thinking: '' }, { type: 'text', text: 'Backup failure on db-01' }), result()].map(read).at(-1)).toEqual({ kind: 'text', text: 'Backup failure on db-01' });
    expect(claudeNamingStep(result({ is_error: true }))).toEqual({ kind: 'failed' });
    expect(claudeNamingStep(result({ subtype: 'error_max_turns' }))).toEqual({ kind: 'failed' });
    expect(claudeNamingStep('not json')).toEqual({ kind: 'continue' });
  });

  it('takes no reply that came without a bare start', () => {
    expect(claudeNamingReader()(result())).toEqual({ kind: 'failed' });
  });

  it('stops at a start with any tool or MCP server, and at the first tool use or tool result', () => {
    expect(claudeNamingStep(init({ tools: ['Bash'] })).kind).toBe('stop');
    expect(claudeNamingStep(init({ mcp_servers: [{ name: 'x', status: 'connected' }] })).kind).toBe('stop');
    expect(claudeNamingStep(said({ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/etc/hosts' } })).kind).toBe('stop');
    expect(claudeNamingStep(said({ type: 'text', text: 'a' }, { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} })).kind).toBe('stop');
    expect(claudeNamingStep(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } })).kind).toBe('stop');
  });
});

describe('the Codex run that names a chat', () => {
  it('starts its own app-server under a permission profile that denies every path', () => {
    expect(codexNamingLaunchArgs()).toEqual([
      'app-server',
      '-c', `default_permissions="${CODEX_NAMING_PROFILE}"`,
      '-c', `permissions.${CODEX_NAMING_PROFILE}.filesystem={":root"="deny"}`,
    ]);
  });

  it('opens one ephemeral thread that reports every model item, asks nothing, and uses the naming instructions', () => {
    const thread = codexNamingThread({ cwd: '/data/chats/naming', model: 'gpt-6-luna', effort: 'low', userMcpServers: ['conduit', 'tmux'] });
    expect(thread).toMatchObject({ ephemeral: true, experimentalRawEvents: true, cwd: '/data/chats/naming', model: 'gpt-6-luna', approvalPolicy: 'never', baseInstructions: NAMING_INSTRUCTIONS });
    expect(thread).not.toHaveProperty('sandbox');
    const config = thread.config as Record<string, unknown>;
    expect(config).toMatchObject({ ...CODEX_TOOLS_OFF, model_reasoning_effort: 'low', 'mcp_servers.conduit.enabled': false, 'mcp_servers.tmux.enabled': false });
    expect(Object.entries(config).filter(([k, v]) => /^mcp_servers\.[^.]+$/.test(k) || (k.startsWith('mcp_servers.') && v !== false))).toEqual([]);
  });

  it('leaves the model and effort to Codex when there is none to pick, and refuses a server it cannot turn off', () => {
    const plain = codexNamingThread({ cwd: '/n', model: null, effort: null, userMcpServers: [] });
    expect(plain).not.toHaveProperty('model');
    expect(plain.config).not.toHaveProperty('model_reasoning_effort');
    expect(() => codexNamingThread({ cwd: '/n', model: null, effort: null, userMcpServers: ['my.server'] })).toThrow(NamingRefused);
  });

  it("checks Codex's answer: the naming profile, a read-only offline sandbox, no approvals and no instruction files", () => {
    const good = { activePermissionProfile: { id: CODEX_NAMING_PROFILE, extends: null }, sandbox: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never', instructionSources: [] };
    expect(codexNamingThreadProblems(good)).toEqual([]);
    expect(codexNamingThreadProblems({ ...good, activePermissionProfile: null })).toEqual(['the naming permission profile is not active']);
    expect(codexNamingThreadProblems({ ...good, sandbox: { type: 'workspaceWrite', networkAccess: false } })).toHaveLength(1);
    expect(codexNamingThreadProblems({ ...good, approvalPolicy: 'on-request', instructionSources: ['/x/AGENTS.md'] })).toHaveLength(2);
  });

  it('takes the agent message of a completed turn', () => {
    expect(codexNamingStep('rawResponseItem/completed', { item: { type: 'message', role: 'assistant' } })).toEqual({ kind: 'continue' });
    expect(codexNamingStep('rawResponseItem/completed', { item: { type: 'additional_tools' } })).toEqual({ kind: 'continue' });
    expect(codexNamingStep('item/completed', { item: { type: 'agentMessage', text: 'Backup failure on db-01' } })).toEqual({ kind: 'text', text: 'Backup failure on db-01' });
    expect(codexNamingStep('turn/completed', { turn: { status: 'completed' } })).toEqual({ kind: 'done' });
    expect(codexNamingStep('turn/completed', { turn: { status: 'failed' } })).toEqual({ kind: 'failed' });
  });

  it('stops at the first call of any kind the model makes, and at any other item', () => {
    for (const type of ['custom_tool_call', 'function_call', 'local_shell_call', 'web_search_call', 'tool_search_call', 'image_generation_call', 'something_new']) {
      expect(codexNamingStep('rawResponseItem/completed', { item: { type } }).kind).toBe('stop');
    }
    for (const type of ['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch', 'collabAgentToolCall']) {
      expect(codexNamingStep('item/started', { item: { type } }).kind).toBe('stop');
    }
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

  it('uses the tested catalog while Codex has not listed its models', () => {
    expect(codexNamingChoice([], null)).toEqual({ model: 'gpt-6-luna', effort: 'low' });
  });
});
