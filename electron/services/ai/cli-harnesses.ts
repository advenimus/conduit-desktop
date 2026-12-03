/**
 * CLI harness catalog — launch commands, MCP setup, and metadata for
 * every coding-agent CLI Conduit can host in the agent panel.
 *
 * No Electron imports, so renderer tests can compare IDs.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { EngineType } from './engines/engine.js';
import { findProgram } from './providers/find-program.js';
import type { ProviderProgram } from './providers/provider-versions.js';
import { AGENT_TOKEN_ENV } from '../agent-session-tokens.js';
import { ensureConduitServerApproved } from './agent-mcp-approval.js';
import type { McpServerLaunch } from './conduit-mcp-launch.js';

export const ENGINE_TYPES: EngineType[] = ['claude-code', 'codex'];

export const PROGRAMS: Record<EngineType, ProviderProgram> = { 'claude-code': 'claude', codex: 'codex' };

export interface CliHarness {
  id: EngineType;
  name: string;
  description: string;
  /** Binary shown in UI copy. */
  cli: string;
  /** Preferred spawn binary. */
  command: string;
  args: string[];
  installUrl: string;
  instructionFile: 'CLAUDE.md' | 'AGENTS.md';
}

const HARNESSES: Record<EngineType, CliHarness> = {
  'claude-code': {
    id: 'claude-code',
    name: 'Claude',
    description: "Anthropic's coding agent. Uses your Claude subscription.",
    cli: 'claude',
    command: 'claude',
    args: [],
    installUrl: 'https://code.claude.com/docs/en/setup',
    instructionFile: 'CLAUDE.md',
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    description: "OpenAI's coding agent. Uses your ChatGPT or API plan.",
    cli: 'codex',
    command: 'codex',
    args: [],
    installUrl: 'https://github.com/openai/codex#installing-and-running-codex-cli',
    instructionFile: 'AGENTS.md',
  },
};

export function isKnownEngineType(id: string): id is EngineType {
  return (ENGINE_TYPES as string[]).includes(id);
}

export function getHarness(id: EngineType): CliHarness {
  return HARNESSES[id];
}

export function getLaunchSpec(id: EngineType): { command: string; args: string[] } {
  const harness = HARNESSES[id];
  return { command: harness.command, args: harness.args };
}

export function mcpSetupCommand(id: EngineType, launch: McpServerLaunch, socketPath: string): string {
  const env = Object.entries({ ...launch.env, CONDUIT_SOCKET_PATH: socketPath }).map(([key, value]) => `-e ${key}="${value}"`).join(' ');
  const run = [launch.command, ...launch.args].map((part) => `"${part}"`).join(' ');
  switch (id) {
    case 'claude-code':
      return `claude mcp add --transport stdio --scope project conduit ${env} -- ${run}`;
    case 'codex':
      return `codex mcp add conduit ${env} -- ${run}`;
  }
}

export interface ProjectMcpFile {
  relativePath: string;
  contents: string;
}

function stdioMcpServer(launch: McpServerLaunch, socketPath: string, conduitEnv: string) {
  return {
    type: 'stdio',
    command: launch.command,
    args: launch.args,
    env: {
      ...launch.env,
      CONDUIT_SOCKET_PATH: socketPath,
      CONDUIT_ENV: conduitEnv,
      CONDUIT_INTERNAL_AGENT: '1',
    },
  };
}

// JSON string escapes are a subset of TOML basic-string escapes.
function tomlString(value: string): string {
  return JSON.stringify(value);
}

function tomlProjectConfig(
  server: ReturnType<typeof stdioMcpServer>,
  extraLines: string[] = [],
): string {
  return [
    '[mcp_servers.conduit]',
    `command = ${tomlString(server.command)}`,
    `args = [${server.args.map(tomlString).join(', ')}]`,
    ...extraLines,
    '',
    '[mcp_servers.conduit.env]',
    ...Object.entries(server.env).map(([key, value]) => `${key} = ${tomlString(value)}`),
    '',
  ].join('\n');
}

export function projectMcpConfigFiles(
  id: EngineType,
  launch: McpServerLaunch,
  socketPath: string,
  conduitEnv: string,
): ProjectMcpFile[] {
  const server = stdioMcpServer(launch, socketPath, conduitEnv);
  const files: ProjectMcpFile[] = [
    {
      relativePath: '.mcp.json',
      contents: JSON.stringify({ mcpServers: { conduit: server } }, null, 2) + '\n',
    },
  ];

  // Codex never reads .mcp.json. A trusted project's .codex/config.toml overrides
  // the user's global `conduit` entry, which may point at another Conduit build.
  // Codex hands an MCP server only the variables it lists, so the session token is named here.
  if (id === 'codex') {
    files.push({
      relativePath: '.codex/config.toml',
      contents: tomlProjectConfig(server, [`env_vars = [${tomlString(AGENT_TOKEN_ENV)}]`]),
    });
  }

  return files;
}

/** Installed means found on PATH or in a known install folder, as the chat engines find it. */
export function checkAllHarnessesAvailable(): Record<EngineType, boolean> {
  return Object.fromEntries(ENGINE_TYPES.map((id) => [id, findProgram(PROGRAMS[id]) !== null])) as Record<EngineType, boolean>;
}

export function writeProjectMcpFiles(
  agentDir: string,
  id: EngineType,
  launch: McpServerLaunch,
  socketPath: string,
  conduitEnv: string,
): void {
  for (const file of projectMcpConfigFiles(id, launch, socketPath, conduitEnv)) {
    const fullPath = path.join(agentDir, file.relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const existing = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf-8') : '';
    if (existing.trim() !== file.contents.trim()) {
      fs.writeFileSync(fullPath, file.contents, 'utf-8');
    }
  }

  if (id === 'claude-code') {
    try {
      ensureConduitServerApproved(agentDir);
    } catch (err) {
      console.warn('[cli-harnesses] Could not approve the conduit MCP server for', agentDir, err);
    }
  }
}

