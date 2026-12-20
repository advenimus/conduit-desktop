/** A session the agent opens shows as a card in the chat, right after the tool call that opened it. */
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages from "../ChatMessages";
import { newTranscript, applyChatEvents } from "../../../lib/chatEvents";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";

vi.mock("../SessionPreview", () => ({ default: () => <div /> }));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  useOpenSessionsStore.setState({
    sessions: [{
      sessionId: "s-ssh", name: "hd-backup", connectionType: "ssh", vault: null, entryId: "e-1",
      openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false,
    }],
  });
});

describe("session cards in the chat", () => {
  it("shows a card after the call that opened a session, and none for other calls", () => {
    const transcript = applyChatEvents(newTranscript("claude"), [
      { type: "user_message", text: "Check the backup server" },
      { type: "tool_call", id: "t-1", name: "mcp__conduit__connection_open_entry", input: { entry_id: "e-1" } },
      { type: "tool_result", id: "t-1", output: JSON.stringify({ id: "s-ssh", connection_type: "ssh" }), isError: false },
      { type: "tool_call", id: "t-2", name: "mcp__conduit__terminal_execute", input: { session_id: "s-ssh", command: "df -h" } },
      { type: "tool_result", id: "t-2", output: JSON.stringify({ id: "s-ssh", output: "ok" }), isError: false },
      { type: "text_delta", text: "There is room." },
    ]);
    const { container } = render(<ChatMessages transcript={transcript} pending={null} />);

    const cards = container.querySelectorAll("[data-cv-session-card]");
    expect(cards).toHaveLength(1);
    expect((cards[0] as HTMLElement).dataset.cvSessionCardId).toBe("s-ssh");
    const rows = [...container.querySelectorAll("[data-cv-chat-tool], [data-cv-session-card]")];
    expect(rows.map((r) => (r.hasAttribute("data-cv-session-card") ? "card" : "tool"))).toEqual(["tool", "card", "tool"]);
  });
});
