import { describe, it, expect } from "vitest";
import { ENGINE_TYPES as rendererIds, AI_HARNESSES, getHarness, mcpSetupCommand } from "../ai-harnesses";
import { ENGINE_TYPES as mainIds, mcpSetupCommand as mainSetupCommand } from "../../../electron/services/ai/cli-harnesses";
import { conduitMcpLaunch } from "../../../electron/services/ai/conduit-mcp-launch";

describe("renderer harness catalog", () => {
  it("offers only Claude and Codex as terminal agents", () => {
    expect(AI_HARNESSES.map((h) => h.name)).toEqual(["Claude", "Codex"]);
  });

  it("uses the same engine ids as the main-process catalog", () => {
    expect([...rendererIds]).toEqual([...mainIds]);
  });

  it("has one entry per engine id", () => {
    expect(AI_HARNESSES.map((h) => h.id)).toEqual([...rendererIds]);
  });

  it("resolves display metadata for every engine", () => {
    for (const id of rendererIds) {
      const harness = getHarness(id);
      expect(harness.name.length).toBeGreaterThan(0);
      expect(harness.cli.length).toBeGreaterThan(0);
    }
  });

  it("shows the same MCP setup command the main process builds", () => {
    const launch = conduitMcpLaunch("/Applications/Conduit.app/Contents/Resources/mcp/dist/index.js", "/Applications/Conduit.app/Contents/MacOS/Conduit");
    for (const id of rendererIds) {
      expect(mcpSetupCommand(id, launch, "/tmp/conduit.sock")).toBe(mainSetupCommand(id, launch, "/tmp/conduit.sock"));
    }
  });
});
