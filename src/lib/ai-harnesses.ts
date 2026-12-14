import type { ChatProvider } from "./chatEvents";

export type EngineType = "claude-code" | "codex";

export const ENGINE_TYPES: EngineType[] = ["claude-code", "codex"];

/** The program each chat provider runs, so every place a chat names its provider shows the same logo. */
export const PROVIDER_ENGINES = { claude: "claude-code", codex: "codex" } as const satisfies Record<ChatProvider, EngineType>;

export interface AiHarnessInfo {
  id: EngineType;
  name: string;
  description: string;
  cli: string;
}

const HARNESSES: Record<EngineType, AiHarnessInfo> = {
  "claude-code": {
    id: "claude-code",
    name: "Claude",
    description: "Anthropic's coding agent. Uses your Claude subscription.",
    cli: "claude",
  },
  codex: {
    id: "codex",
    name: "Codex",
    description: "OpenAI's coding agent. Uses your ChatGPT or API plan.",
    cli: "codex",
  },
};

export const AI_HARNESSES: AiHarnessInfo[] = ENGINE_TYPES.map((id) => HARNESSES[id]);

export function getHarness(id: EngineType): AiHarnessInfo {
  return HARNESSES[id];
}

/** How the app says to start its MCP server: the agent helper program (see electron/services/ai/conduit-mcp-launch.ts). */
export interface McpServerLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export function mcpSetupCommand(id: EngineType, launch: McpServerLaunch, socketPath: string): string {
  const env = Object.entries({ ...launch.env, CONDUIT_SOCKET_PATH: socketPath }).map(([key, value]) => `-e ${key}="${value}"`).join(" ");
  const run = [launch.command, ...launch.args].map((part) => `"${part}"`).join(" ");
  switch (id) {
    case "claude-code":
      return `claude mcp add --transport stdio --scope project conduit ${env} -- ${run}`;
    case "codex":
      return `codex mcp add conduit ${env} -- ${run}`;
  }
}
