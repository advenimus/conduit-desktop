/**
 * CLI harness catalog — launch commands, MCP setup, and metadata for
 * every coding-agent CLI Conduit can host in the agent panel.
 *
 * No Electron imports, so renderer tests can compare IDs.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EngineType } from './engines/engine.js';
import { AGENT_TOKEN_ENV } from '../agent-session-tokens.js';
import { ensureConduitServerApproved } from './agent-mcp-approval.js';

const execFileAsync = promisify(execFile);

export const ENGINE_TYPES: EngineType[] = ['claude-code', 'codex'];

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
  loginHintInstalled: string;
  loginHintMissing: string;
  instructionFile: 'CLAUDE.md' | 'AGENTS.md';
}

const HARNESSES: Record<EngineType, CliHarness> = {
  'claude-code': {
    id: 'claude-code',
    name: 'Claude Code',
    description: "Anthropic's coding agent. Uses your Claude subscription.",
    cli: 'claude',
    command: 'claude',
    args: [],
    installUrl: 'https://code.claude.com/docs/en/setup',
    loginHintInstalled: 'Authenticated via claude login',
    loginHintMissing: "Run 'claude login' in your terminal to authenticate",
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
    loginHintInstalled: 'Authenticated via codex login',
    loginHintMissing: "Run 'codex login' in your terminal to authenticate",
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

export function mcpSetupCommand(id: EngineType, mcpPath: string, socketPath: string): string {
  switch (id) {
    case 'claude-code':
      return `claude mcp add --transport stdio --scope project conduit -e CONDUIT_SOCKET_PATH="${socketPath}" -- node "${mcpPath}"`;
    case 'codex':
      return `codex mcp add conduit -e CONDUIT_SOCKET_PATH="${socketPath}" -- node "${mcpPath}"`;
  }
}

export interface ProjectMcpFile {
  relativePath: string;
  contents: string;
}

function stdioMcpServer(mcpPath: string, socketPath: string, conduitEnv: string) {
  return {
    type: 'stdio',
    command: 'node',
    args: [mcpPath],
    env: {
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
  mcpPath: string,
  socketPath: string,
  conduitEnv: string,
): ProjectMcpFile[] {
  const server = stdioMcpServer(mcpPath, socketPath, conduitEnv);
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

export async function binaryVersion(bin: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, ['--version'], { timeout: 5000 });
    const text = `${stdout}${stderr}`.trim();
    return text.length > 0 ? text : 'ok';
  } catch {
    return null;
  }
}

export async function checkHarnessAvailable(id: EngineType): Promise<boolean> {
  return (await binaryVersion(getLaunchSpec(id).command)) !== null;
}

export async function checkAllHarnessesAvailable(): Promise<Record<EngineType, boolean>> {
  const entries = await Promise.all(
    ENGINE_TYPES.map(async (id) => [id, await checkHarnessAvailable(id)] as const),
  );
  return Object.fromEntries(entries) as Record<EngineType, boolean>;
}

export function writeProjectMcpFiles(
  agentDir: string,
  id: EngineType,
  mcpPath: string,
  socketPath: string,
  conduitEnv: string,
): void {
  for (const file of projectMcpConfigFiles(id, mcpPath, socketPath, conduitEnv)) {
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

