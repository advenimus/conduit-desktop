import { describe, expect, it } from "vitest";
import { closesTab } from "../sessionEnd";

const stopped = (ended: boolean, error: string | null = null) => ({ error, ended });

describe("closesTab", () => {
  it.each(["ssh", "rdp"] as const)("closes the tab of an %s session that was ended on purpose", (type) => {
    expect(closesTab({ type }, stopped(true))).toBe(true);
  });

  it("closes a local shell that exited cleanly, though nobody says it was ended", () => {
    expect(closesTab({ type: "local_shell" }, stopped(false))).toBe(true);
  });

  it.each([
    ["a local shell that exited with a failure", "local_shell", "Process exited with code 1"],
    ["an SSH session that dropped", "ssh", null],
    ["an RDP session that dropped", "rdp", null],
  ] as const)("keeps %s", (_, type, error) => {
    expect(closesTab({ type }, stopped(false, error))).toBe(false);
  });
});
