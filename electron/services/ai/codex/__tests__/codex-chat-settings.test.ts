import { describe, expect, it } from 'vitest';
import { chatSettings, codexApprovalMode, settingsProblems } from '../codex-chat-settings.js';
import { TOOL_CLASSES } from '../../tool-classes.js';

const SERVER = { command: 'node', args: ['/app/mcp/dist/index.js'], env: { CONDUIT_SOCKET_PATH: '/tmp/conduit.sock' } };

const settings = (over: Partial<Parameters<typeof chatSettings>[0]> = {}) =>
  chatSettings({ cwd: '/data/codex-chat', model: null, userMcpServers: [], conduitServer: SERVER, ...over });

/** The thread/start reply Codex 0.173 sent for a chat with Conduit's settings (from the recordings). */
const recordedReply = () => ({
  thread: { id: 't1' },
  instructionSources: [] as string[],
  approvalPolicy: 'on-request',
  approvalsReviewer: 'user',
  sandbox: { type: 'readOnly', networkAccess: false } as Record<string, unknown>,
  reasoningEffort: 'low',
});

describe('Codex chat settings', () => {
  it('ask the user about every approval, keep the chat read-only and run it in the Conduit folder', () => {
    const { params } = settings();
    expect(params).toMatchObject({ cwd: '/data/codex-chat', model: null, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' });
  });

  it('remove the built-in shell and other tools and cancel what the user\'s own config adds', () => {
    const { config } = settings().params;
    expect(config).toMatchObject({
      'features.shell_tool': false,
      'features.unified_exec': false,
      'features.view_image': false,
      'features.image_generation': false,
      'features.goals': false,
      'features.sleep_tool': false,
      'features.tool_suggest': false,
      'features.memories': false,
      'agents.enabled': false,
      web_search: 'disabled',
      'features.hooks': false,
      'features.plugins': false,
      'features.apps': false,
      notify: [],
      'skills.include_instructions': false,
      model_reasoning_effort: 'medium',
    });
  });

  it('run on medium unless an effort was picked, and on the effort picked otherwise', () => {
    expect(settings().params.config.model_reasoning_effort).toBe('medium');
    expect(settings({ effort: null }).params.config.model_reasoning_effort).toBe('medium');
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max'] as const) {
      expect(settings({ effort }).params.config.model_reasoning_effort).toBe(effort);
    }
  });

  it('pass the model the user picked', () => {
    expect(settings({ model: 'gpt-6-luna' }).params.model).toBe('gpt-6-luna');
  });

  it('turn off each of the user\'s own MCP servers by name, the one named conduit too', () => {
    const { config } = settings({ userMcpServers: ['conduit', 'tmux', 'playwright'] }).params;
    expect(config).toMatchObject({
      'mcp_servers.conduit.enabled': false,
      'mcp_servers.tmux.enabled': false,
      'mcp_servers.playwright.enabled': false,
    });
  });

  it('attach Conduit\'s own server with an explicit tool timeout, asking before every tool', () => {
    const { serverName, params } = settings({ userMcpServers: ['conduit'] });
    expect(serverName).toBe('conduit_app');
    expect(params.config[`mcp_servers.${serverName}`]).toEqual({
      command: 'node',
      args: ['/app/mcp/dist/index.js'],
      env: { CONDUIT_SOCKET_PATH: '/tmp/conduit.sock' },
      default_tools_approval_mode: 'prompt',
      tool_timeout_sec: 3600,
      tools: expect.any(Object),
    });
  });

  it('set every tool of the class map to ask Conduit before each call, whatever its class, so the chat\'s mode decides in Conduit', () => {
    const { serverName, params } = settings();
    const tools = (params.config[`mcp_servers.${serverName}`] as { tools: Record<string, unknown> }).tools;
    expect(Object.keys(tools).sort()).toEqual(Object.keys(TOOL_CLASSES).sort());
    expect(tools.entry_info).toEqual({ approval_mode: 'prompt' });
    expect(tools.entry_update_notes).toEqual({ approval_mode: 'prompt' });
    expect(tools.credential_delete).toEqual({ approval_mode: 'prompt' });
    expect(tools.secret_reveal).toEqual({ approval_mode: 'prompt' });
    expect(new Set(Object.values(tools).map((t) => JSON.stringify(t)))).toEqual(new Set(['{"approval_mode":"prompt"}']));
  });

  it('never let Codex run a tool without asking, for any class', () => {
    for (const toolClass of ['look', 'act', 'always-ask'] as const) expect(codexApprovalMode(toolClass)).toBe('prompt');
  });

  it('give Conduit\'s server a name none of the user\'s servers has', () => {
    const { serverName, params } = settings({ userMcpServers: ['conduit_app', 'conduit_app_2'] });
    expect(serverName).toBe('conduit_app_3');
    expect(params.config['mcp_servers.conduit_app.enabled']).toBe(false);
    expect(params.config['mcp_servers.conduit_app_2.enabled']).toBe(false);
    expect(params.config['mcp_servers.conduit_app_3.enabled']).toBeUndefined();
  });

  it('attach no server when Conduit\'s tools are not available', () => {
    const { serverName, params } = settings({ conduitServer: null });
    expect(serverName).toBeNull();
    expect(Object.keys(params.config).filter((k) => k.startsWith('mcp_servers.'))).toEqual([]);
  });

  it('refuse a user server name that cannot be turned off by name', () => {
    expect(() => settings({ userMcpServers: ['tmux', 'my.server'] })).toThrow(/"my\.server"/);
    expect(() => settings({ userMcpServers: ['a b'] })).toThrow(/cannot turn off/);
  });
});

describe('Codex\'s answer to a chat\'s settings', () => {
  it('passes when it took every setting', () => {
    expect(settingsProblems(recordedReply())).toEqual([]);
  });

  it('fails when approvals go to a reviewer other than the user', () => {
    expect(settingsProblems({ ...recordedReply(), approvalsReviewer: 'auto_review' })).toEqual([
      'approvals go to "auto_review", not to you',
    ]);
  });

  it('fails when the chat may write files or reach the network', () => {
    expect(settingsProblems({ ...recordedReply(), sandbox: { type: 'workspaceWrite', networkAccess: false } })).toEqual([
      'the chat may change files ("workspaceWrite")',
    ]);
    expect(settingsProblems({ ...recordedReply(), sandbox: { type: 'readOnly', networkAccess: true } })).toEqual([
      'the chat may reach the network',
    ]);
  });

  it('fails when Codex loaded instruction files', () => {
    expect(settingsProblems({ ...recordedReply(), instructionSources: ['/home/user/.codex/AGENTS.md'] })).toEqual([
      'Codex loaded 1 instruction file of its own',
    ]);
  });

  it('counts every instruction file Codex loaded', () => {
    expect(settingsProblems({ ...recordedReply(), instructionSources: ['/a/AGENTS.md', '/b/AGENTS.md'] })).toEqual([
      'Codex loaded 2 instruction files of its own',
    ]);
  });

  it('fails when Codex does not say how the chat is sandboxed', () => {
    expect(settingsProblems({ ...recordedReply(), sandbox: null })).toEqual(['the chat may change files (undefined)']);
    expect(settingsProblems({ ...recordedReply(), sandbox: 'readOnly' })).toEqual(['the chat may change files (undefined)']);
    expect(settingsProblems({ ...recordedReply(), sandbox: [{ type: 'readOnly', networkAccess: false }] })).toEqual(['the chat may change files (undefined)']);
  });

  it('fails when tool calls would not ask', () => {
    expect(settingsProblems({ ...recordedReply(), approvalPolicy: 'never' })).toEqual(['tool calls use the "never" approval rule']);
  });

  it('fails on an answer it cannot read', () => {
    expect(settingsProblems(null)).toEqual(['Codex did not say which settings it took']);
    expect(settingsProblems('ok')).toEqual(['Codex did not say which settings it took']);
    expect(settingsProblems([recordedReply()])).toEqual(['Codex did not say which settings it took']);
    const { instructionSources: _gone, ...noSources } = recordedReply();
    expect(settingsProblems(noSources)).toEqual(['Codex did not say which instruction files it loaded']);
  });
});
