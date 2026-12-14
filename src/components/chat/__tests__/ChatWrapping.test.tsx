/**
 * Every row of a chat is laid out at the column's width, so no wide child (a table, a code line, a
 * long command) can size a row past the pane; long words break inside the column, and only tables and
 * code blocks scroll sideways, each in its own box. The live `reply-wraps-in-pane` scenario measures
 * the same in the real layout.
 */
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages from "../ChatMessages";
import { newTranscript, applyChatEvents, type ChatEvent } from "../../../lib/chatEvents";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const LINK = "https://192.168.50.202:5000/api/events?camera=front_door&label=person&has_clip=1&include_thumbnails=0&limit=500";
const COMMAND = `docker ps -a --format 'table {{.Names}}\\t{{.Status}}'; ${"docker inspect -f '{{.Name}} {{.RestartCount}}' $(docker ps -aq); ".repeat(4)}`;
const REPLY = [
  "All up.",
  "| Container | Status |\n|---|---|\n| jellyfin-old-10.11.6 | Exited (0), the rollback container |",
  `- \`docker-compose.override.yml.a-long-token-with-no-spaces\`\n  - ${LINK}`,
  "```bash\n" + COMMAND + "\n```",
].join("\n\n");

function show(extra: ChatEvent[] = []) {
  const events: ChatEvent[] = [
    { type: "user_message", text: `check ${LINK}` },
    { type: "tool_call", id: "t-1", name: "mcp__conduit__terminal_execute", input: { session_id: "s-1", command: COMMAND } },
    { type: "tool_result", id: "t-1", output: "ok", isError: false },
    { type: "text_delta", text: REPLY },
    { type: "turn_ended", outcome: "done" },
    ...extra,
  ];
  return render(<ChatMessages transcript={applyChatEvents(newTranscript("claude"), events)} pending={null} />);
}

const classes = (el: Element | null | undefined) => (el?.getAttribute("class") ?? "").split(/\s+/);

describe("chat line wrapping", () => {
  it("breaks long words anywhere in the column and keeps the column from growing past the pane", () => {
    const { container } = show();
    const column = container.querySelector("[data-cv-chat-transcript]");
    expect(classes(column)).toEqual(expect.arrayContaining(["wrap-anywhere", "min-w-0"]));
  });

  it("lays a finished reply out at the column's width, not at its widest line", () => {
    const { container } = show();
    const agent = container.querySelector("[data-cv-chat-agent]")!;
    const menu = agent.closest("[data-cv-message-menu]");
    expect(menu).not.toBeNull();
    for (const el of [menu!, agent]) {
      expect(classes(el).filter((c) => /^(items-(start|center|end|baseline)|w-fit|w-max|inline-flex|inline-block)$/.test(c))).toEqual([]);
    }
  });

  it("lets no row of the chat ask for the weaker break that keeps long words whole when sizing", () => {
    const { container } = show([{ type: "turn_ended", outcome: "error", message: `Request failed: ${LINK}`, detail: COMMAND }]);
    const column = container.querySelector("[data-cv-chat-transcript]")!;
    expect([...column.querySelectorAll(".break-words")].map((el) => el.tagName)).toEqual([]);
  });

  it("puts a table in its own box that scrolls sideways, breaking its cells only at spaces", () => {
    const { container } = show();
    const table = container.querySelector("[data-cv-chat-agent] table")!;
    const box = table.parentElement!;
    expect(box.hasAttribute("data-cv-table-scroll")).toBe(true);
    expect(classes(box)).toContain("overflow-x-auto");
    expect(classes(table)).toContain("wrap-normal");
  });

  it("shows a tool call's command on one line when folded and whole when opened", () => {
    const { container } = show();
    const label = container.querySelector("[data-cv-chat-tool] [data-cv-chat-tool-label]");
    expect(label?.textContent).toBe(COMMAND);
    expect(classes(label)).toEqual(expect.arrayContaining(["truncate", "group-open:whitespace-pre-wrap"]));
  });
});
