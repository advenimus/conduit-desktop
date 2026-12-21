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

export { mcpSetupCommand } from "../../electron/services/ai/mcp-setup-command";
export type { McpServerLaunch } from "../../electron/services/ai/conduit-mcp-launch";
