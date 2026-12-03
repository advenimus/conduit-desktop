// How every program is told to start Conduit's MCP server: Conduit's own executable run as Node.
// Many users have no Node.js, and an app opened from Finder or the Dock has no shell PATH, so a bare
// `node` command would leave chats and agents without Conduit's tools. This needs Electron's
// runAsNode fuse on (electron-builder.yml).

export const RUN_AS_NODE_ENV = 'ELECTRON_RUN_AS_NODE';

export interface McpServerLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export function conduitMcpLaunch(mcpServerPath: string, appExecutable: string = process.execPath): McpServerLaunch {
  return { command: appExecutable, args: [mcpServerPath], env: { [RUN_AS_NODE_ENV]: '1' } };
}
