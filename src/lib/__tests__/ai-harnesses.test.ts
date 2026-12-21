import { describe, it, expect } from "vitest";
import { ENGINE_TYPES as rendererIds, AI_HARNESSES, getHarness, mcpSetupCommand } from "../ai-harnesses";
import { ENGINE_TYPES as mainIds } from "../../../electron/services/ai/cli-harnesses";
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

  it("keeps special characters literal in the helper and socket paths", () => {
    const launch = conduitMcpLaunch("/Volumes/$Archive/O'Brien/conduit-mcp");
    expect(mcpSetupCommand("codex", launch, "/tmp/$HOME.sock", "posix")).toBe(
      `codex mcp add conduit --env CONDUIT_SOCKET_PATH='/tmp/$HOME.sock' -- '/Volumes/$Archive/O'\\''Brien/conduit-mcp'`,
    );
    expect(mcpSetupCommand("codex", launch, "/tmp/$HOME.sock", "powershell")).toBe(
      `codex mcp add conduit --env CONDUIT_SOCKET_PATH='/tmp/$HOME.sock' -- '/Volumes/$Archive/O''Brien/conduit-mcp'`,
    );
  });

  it("uses Codex's long environment option for each variable and quotes paths with spaces", () => {
    const launch = { ...conduitMcpLaunch("/My Apps/conduit-mcp"), args: ["--profile", "My Profile"], env: { CONDUIT_ENV: "preview" } };
    expect(mcpSetupCommand("codex", launch, "/Application Support/conduit.sock")).toBe(
      'codex mcp add conduit --env CONDUIT_ENV="preview" --env CONDUIT_SOCKET_PATH="/Application Support/conduit.sock" -- "/My Apps/conduit-mcp" "--profile" "My Profile"',
    );
  });
});
