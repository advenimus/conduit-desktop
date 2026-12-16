// The settings every Codex chat sends on thread/start, thread/resume and thread/fork, and the check
// of Codex's answer. Codex has no switch to ignore the user's own config.toml, so each thing it could
// add to a Conduit chat is cancelled here, per chat: the built-in shell and other tools, an AI reviewer
// answering approvals, a wider sandbox, hooks, plugins, skills, sub-agents, a notify program and the
// user's own MCP servers. These were checked on the tested Codex version only; a newer one may read
// settings this list does not cancel.

import { TOOL_CLASSES, type ToolClass } from '../tool-classes.js';
import { defaultEffort, type ChatEffort } from '../../chats/chat-effort.js';

export interface ConduitServer {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface ChatSettingsInput {
  /** The Conduit-owned empty folder the chat runs in. */
  cwd: string;
  /** null leaves the choice to Codex. */
  model: string | null;
  /** null: medium, Conduit's default. */
  effort?: ChatEffort | null;
  /** The names of the user's own MCP servers, from config/read. */
  userMcpServers: readonly string[];
  /** Conduit's MCP server for this chat. */
  conduitServer: ConduitServer;
}

export interface ChatSettings {
  /** The name Conduit's server has in this chat. */
  serverName: string;
  params: {
    cwd: string;
    model: string | null;
    approvalPolicy: 'on-request';
    approvalsReviewer: 'user';
    sandbox: 'read-only';
    config: Record<string, unknown>;
  };
}

export const CONDUIT_SERVER_NAME = 'conduit_app';

/** Long enough for a tool that waits on the user inside Conduit; Codex's own default is 300 seconds. */
export const TOOL_TIMEOUT_SEC = 3600;

const BUILT_IN_TOOLS_OFF = {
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
} as const;

const USER_CONFIG_OFF = {
  'features.hooks': false,
  'features.plugins': false,
  'features.apps': false,
  notify: [],
  'skills.include_instructions': false,
} as const;

/**
 * Everything a Codex chat turns off, as config keys: its built-in tools and what the user's own config
 * could add. A one-shot run that must use no tool (naming a chat) turns off the same.
 */
export const CODEX_TOOLS_OFF: Readonly<Record<string, boolean | string | readonly never[]>> = { ...BUILT_IN_TOOLS_OFF, ...USER_CONFIG_OFF };

/** How Codex treats a call of a tool of each class before it runs it. */
const APPROVAL_BY_CLASS: Readonly<Record<ToolClass, 'prompt'>> = Object.freeze({ look: 'prompt', act: 'prompt', 'always-ask': 'prompt' });

/**
 * Codex asks Conduit about every call of every class: the chat's mode can change at any time but
 * Codex reads this only when a thread opens, and a call Codex ran unasked would wait for its answer in
 * the main process, where a wait past about 30 seconds hands the call back to the model.
 */
export function codexApprovalMode(toolClass: ToolClass): 'prompt' {
  return APPROVAL_BY_CLASS[toolClass];
}

function toolApprovals(): Record<string, { approval_mode: 'prompt' }> {
  return Object.fromEntries(Object.entries(TOOL_CLASSES).map(([tool, toolClass]) => [tool, { approval_mode: codexApprovalMode(toolClass) }]));
}

/** A name that works as one key in a dotted config path. */
const PLAIN_NAME = /^[A-Za-z0-9_-]+$/;

export class CodexSettingsError extends Error {}

function freeServerName(taken: ReadonlySet<string>): string {
  if (!taken.has(CONDUIT_SERVER_NAME)) return CONDUIT_SERVER_NAME;
  let n = 2;
  while (taken.has(`${CONDUIT_SERVER_NAME}_${n}`)) n++;
  return `${CONDUIT_SERVER_NAME}_${n}`;
}

export function chatSettings({ cwd, model, effort, userMcpServers, conduitServer }: ChatSettingsInput): ChatSettings {
  const config: Record<string, unknown> = { ...CODEX_TOOLS_OFF, model_reasoning_effort: effort ?? defaultEffort('codex') };
  for (const name of userMcpServers) {
    if (!PLAIN_NAME.test(name)) {
      throw new CodexSettingsError(
        `Conduit cannot turn off your Codex MCP server "${name}" for this chat, so the chat did not start. Rename it in your Codex config to letters, digits, "_" and "-" only.`,
      );
    }
    config[`mcp_servers.${name}.enabled`] = false;
  }
  const serverName = freeServerName(new Set(userMcpServers));
  config[`mcp_servers.${serverName}`] = {
    command: conduitServer.command,
    args: conduitServer.args,
    env: conduitServer.env,
    default_tools_approval_mode: 'prompt',
    tool_timeout_sec: TOOL_TIMEOUT_SEC,
    tools: toolApprovals(),
  };
  return {
    serverName,
    params: { cwd, model, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only', config },
  };
}

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** What in Codex's answer to thread/start, resume or fork differs from the chat's settings; [] when nothing. */
export function settingsProblems(reply: unknown): string[] {
  const answer = record(reply);
  if (!answer) return ['Codex did not say which settings it took'];
  const problems: string[] = [];
  if (answer.approvalPolicy !== 'on-request') problems.push(`tool calls use the ${JSON.stringify(answer.approvalPolicy)} approval rule`);
  if (answer.approvalsReviewer !== 'user') problems.push(`approvals go to ${JSON.stringify(answer.approvalsReviewer)}, not to you`);
  const sandbox = record(answer.sandbox);
  if (sandbox?.type !== 'readOnly') problems.push(`the chat may change files (${JSON.stringify(sandbox?.type)})`);
  else if (sandbox.networkAccess !== false) problems.push('the chat may reach the network');
  const sources = answer.instructionSources;
  if (!Array.isArray(sources)) problems.push('Codex did not say which instruction files it loaded');
  else if (sources.length > 0) problems.push(`Codex loaded ${sources.length} instruction file${sources.length === 1 ? '' : 's'} of its own`);
  return problems;
}
