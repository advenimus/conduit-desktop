// How every program is told to start Conduit's MCP server: the agent helper, a small program of its own
// built from mcp/ (scripts/agent-helper/). The Conduit program does not run as plain Node (the runAsNode
// fuse is off in electron-builder.yml), and many users have no Node.js, so the helper carries its own.

import path from 'node:path';

export interface McpServerLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface AgentHelperLocation {
  packaged: boolean;
  resourcesPath: string;
  appPath: string;
  platform: NodeJS.Platform;
  arch: string;
}

export function agentHelperPath(where: AgentHelperLocation): string {
  const file = where.platform === 'win32' ? 'conduit-mcp.exe' : 'conduit-mcp';
  if (where.packaged) return path.join(where.resourcesPath, 'agent-helper', file);
  return path.join(where.appPath, 'mcp', 'helper', `${where.platform}-${where.arch}`, file);
}

export function conduitMcpLaunch(helperPath: string): McpServerLaunch {
  return { command: helperPath, args: [], env: {} };
}
