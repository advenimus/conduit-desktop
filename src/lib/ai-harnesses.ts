export type EngineType = "claude-code" | "codex";

export const ENGINE_TYPES: EngineType[] = ["claude-code", "codex"];

export interface AiHarnessInfo {
  id: EngineType;
  name: string;
  description: string;
  cli: string;
  loginHintInstalled: string;
  loginHintMissing: string;
}

const HARNESSES: Record<EngineType, AiHarnessInfo> = {
  "claude-code": {
    id: "claude-code",
    name: "Claude Code",
    description: "Anthropic's coding agent. Uses your Claude subscription.",
    cli: "claude",
    loginHintInstalled: "Authenticated via claude login",
    loginHintMissing: "Run 'claude login' in your terminal to authenticate",
  },
  codex: {
    id: "codex",
    name: "Codex",
    description: "OpenAI's coding agent. Uses your ChatGPT or API plan.",
    cli: "codex",
    loginHintInstalled: "Authenticated via codex login",
    loginHintMissing: "Run 'codex login' in your terminal to authenticate",
  },
};

export const AI_HARNESSES: AiHarnessInfo[] = ENGINE_TYPES.map((id) => HARNESSES[id]);

export function isEngineType(id: string): id is EngineType {
  return (ENGINE_TYPES as string[]).includes(id);
}

export function getHarness(id: EngineType): AiHarnessInfo {
  return HARNESSES[id];
}

export function mcpSetupCommand(id: EngineType, mcpPath: string, socketPath: string): string {
  switch (id) {
    case "claude-code":
      return `claude mcp add --transport stdio --scope project conduit -e CONDUIT_SOCKET_PATH="${socketPath}" -- node "${mcpPath}"`;
    case "codex":
      return `codex mcp add conduit -e CONDUIT_SOCKET_PATH="${socketPath}" -- node "${mcpPath}"`;
  }
}
