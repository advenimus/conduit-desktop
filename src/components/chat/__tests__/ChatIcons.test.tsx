/** The transcript draws each concept with the shape both apps share (docs/REMOTE_LINK.md, Chat icons), named here by the classes Lucide puts on them. */
import { render } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setIconPack } from "@conduit/design-system/icons";
import ChatMessages from "../ChatMessages";
import ToolRow from "../ToolRow";
import { newTranscript, applyChatEvents, type ChatEvent } from "../../../lib/chatEvents";

beforeAll(() => setIconPack("lucide"));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

function show(events: ChatEvent[]) {
  return render(<ChatMessages transcript={applyChatEvents(newTranscript("claude"), events)} pending={null} />).container;
}

const shapes = (el: Element | null) =>
  [...(el?.querySelectorAll("svg") ?? [])].map((svg) => [...svg.classList].find((c) => c.startsWith("lucide-")));

describe("chat icons", () => {
  it("draws thinking as a plain line, with no icon", () => {
    const container = show([{ type: "user_message", text: "hi" }, { type: "thinking" }]);
    expect(container.querySelector("[data-cv-chat-thinking]")).not.toBeNull();
    expect(shapes(container.querySelector("[data-cv-chat-thinking]"))).toEqual([]);
  });

  it("marks a saved memory with the bookmark", () => {
    const container = show([
      { type: "user_message", text: "hi" },
      { type: "memory_changed", id: "note-1", change: { action: "saved", vault: { id: "v", name: "Personal", kind: "personal" }, memory_id: "m1", text: "I like short answers", at: "2026-12-12T10:00:00.000Z" } },
    ] as ChatEvent[]);
    expect(shapes(container.querySelector("[data-cv-chat-memory]"))).toContain("lucide-bookmark");
  });

  it("marks a tool call by its outcome only, a circled check or cross, with no wrench", () => {
    const container = show([
      { type: "user_message", text: "hi" },
      { type: "tool_call", id: "t1", name: "mcp__conduit__terminal_execute", input: { command: "uptime", session_id: "s1" } },
      { type: "tool_result", id: "t1", output: "ok", isError: false },
      { type: "tool_call", id: "t2", name: "mcp__conduit__terminal_execute", input: { command: "reboot", session_id: "s1" } },
      { type: "tool_result", id: "t2", output: "no", isError: true },
      { type: "turn_ended", outcome: "done" },
    ]);
    const done = shapes(container.querySelector('[data-cv-chat-tool="done"] summary'));
    expect(done).not.toContain("lucide-wrench");
    expect(done).toContain("lucide-circle-check");
    expect(container.querySelector('[data-cv-chat-tool="done"] summary svg.lucide-circle-check')?.classList.contains("text-success")).toBe(true);
    expect(shapes(container.querySelector('[data-cv-chat-tool="error"] summary'))).toContain("lucide-circle-x");
  });

  it("marks a call that did not finish with a muted circled stop, never an empty square that reads as a checkbox", () => {
    const { container } = render(<ToolRow block={{ kind: "tool", id: "t3", name: "mcp__conduit__web_click", input: {}, status: "cut_off" }} />);
    const summary = container.querySelector('[data-cv-chat-tool="cut_off"] summary');
    expect(shapes(summary)).toContain("lucide-circle-stop");
    expect(shapes(summary)).not.toContain("lucide-square");
    expect(summary?.querySelector("svg.lucide-circle-stop")?.closest(".text-ink-muted")).not.toBeNull();
    expect(summary?.textContent).toContain("Did not finish");
  });
});
