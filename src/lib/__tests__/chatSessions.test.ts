/** A tool call that opened a session is where the chat shows that session's card. */
import { describe, expect, it } from "vitest";
import { openedSessionId } from "../chatSessions";
import type { AgentBlock } from "../chatEvents";

type Tool = Extract<AgentBlock, { kind: "tool" }>;

const tool = (name: string, output: unknown, status: Tool["status"] = "done"): Tool => ({
  kind: "tool", id: "t-1", name, input: {}, status, output: typeof output === "string" ? output : JSON.stringify(output, null, 2),
});

describe("openedSessionId", () => {
  it("reads the session a Claude or Codex chat opened with each opening tool", () => {
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", { id: "s-rdp", entry_id: "e-1", connection_type: "rdp" }))).toBe("s-rdp");
    expect(openedSessionId(tool("connection_open_entry", { id: "s-ssh", reused: true }))).toBe("s-ssh");
    expect(openedSessionId(tool("mcp__conduit__connection_open", { id: "s-vnc", connection_type: "vnc" }))).toBe("s-vnc");
    expect(openedSessionId(tool("mcp__conduit__local_shell_create", { session_id: "s-shell", shell_type: "default" }))).toBe("s-shell");
  });

  it("finds no session for other tools, calls still running or failed, and output that is not a session", () => {
    expect(openedSessionId(tool("mcp__conduit__terminal_execute", { id: "s-x" }))).toBeNull();
    expect(openedSessionId(tool("mcp__other__connection_open_entry_extra", { id: "s-x" }))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", { id: "s-x" }, "running"))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", { id: "s-x" }, "error"))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", "Vault is locked."))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", { id: 42 }))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", { id: "" }))).toBeNull();
    expect(openedSessionId(tool("mcp__conduit__connection_open_entry", [1, 2]))).toBeNull();
    expect(openedSessionId({ ...tool("connection_open", {}), output: undefined })).toBeNull();
  });
});
