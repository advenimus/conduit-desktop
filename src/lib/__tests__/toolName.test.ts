import { describe, expect, it } from "vitest";
import { toolDisplayName } from "../toolName";

describe("toolDisplayName", () => {
  it("drops the server prefix Claude puts on a tool, whichever server it is", () => {
    expect(toolDisplayName("mcp__conduit__entry_info")).toBe("entry_info");
    expect(toolDisplayName("mcp__other__lookup")).toBe("lookup");
    expect(toolDisplayName("mcp__conduit__a__b")).toBe("a__b");
  });

  it("leaves a bare name, as Codex sends it, and anything that is not a server prefix", () => {
    expect(toolDisplayName("terminal_execute")).toBe("terminal_execute");
    expect(toolDisplayName("mcp__")).toBe("mcp__");
    expect(toolDisplayName("mcp__conduit__")).toBe("mcp__conduit__");
    expect(toolDisplayName("mcp____x")).toBe("mcp____x");
  });
});
