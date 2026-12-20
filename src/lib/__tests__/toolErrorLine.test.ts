import { describe, expect, it } from "vitest";
import { toolErrorLine } from "../toolErrorLine";

describe("toolErrorLine", () => {
  it("is the first line of plain text", () => {
    expect(toolErrorLine('This chat cannot reach the vault "Clinic".\nAdd it first.')).toBe('This chat cannot reach the vault "Clinic".');
  });

  it("reads the message of a JSON error", () => {
    expect(toolErrorLine(JSON.stringify({ code: "VAULT_OUT_OF_REACH", message: "Not allowed." }))).toBe("Not allowed.");
  });

  it("skips blank lines and is empty for nothing", () => {
    expect(toolErrorLine("\n  \nTimed out")).toBe("Timed out");
    expect(toolErrorLine(null)).toBe("");
    expect(toolErrorLine("   ")).toBe("");
  });
});
