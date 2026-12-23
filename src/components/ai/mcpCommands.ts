import { AI_HARNESSES, mcpSetupCommand, type McpServerLaunch } from "../../lib/ai-harnesses";

export interface McpToolCommand {
  label: string;
  command: (launch: McpServerLaunch, socketPath: string) => string;
}

export const MCP_TOOL_COMMANDS: McpToolCommand[] = AI_HARNESSES.map((harness) => ({
  label: harness.name,
  command: (launch, s) => mcpSetupCommand(harness.id, launch, s, navigator.userAgent.includes("Windows") ? "powershell" : "posix"),
}));
